package dictionaryapi

import (
	"context"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/dictionary"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/httpx"
)

// elementDetail is an attribute with its whole definition history, newest first.
type elementDetail struct {
	dictionary.Attribute
	Versions []dictionary.AttributeVersion `json:"versions"`
}

type comparison[V any] struct {
	From    V        `json:"from"`
	To      V        `json:"to"`
	Changed []string `json:"changed"`
}

func (h *Handler) listElements(w http.ResponseWriter, r *http.Request) {
	userID, ok := h.userID(w, r)
	if !ok {
		return
	}
	query := r.URL.Query()
	// The database refuses text that is not UTF-8 or holds a NUL.
	for _, name := range []string{"q", "group", "format_version", "owner", "cursor"} {
		if value := query.Get(name); !utf8.ValidString(value) || strings.ContainsRune(value, 0) {
			badRequest(w, name+" must be valid text")
			return
		}
	}
	filter := dictionary.AttributeFilter{
		Query:           strings.TrimSpace(query.Get("q")),
		GroupID:         query.Get("group"),
		FormatVersionID: query.Get("format_version"),
		OwnerID:         query.Get("owner"),
		Cursor:          query.Get("cursor"),
	}
	if len(filter.Query) > 200 {
		badRequest(w, "q must be at most 200 characters")
		return
	}
	switch query.Get("active") {
	case "":
	case "true", "false":
		active := query.Get("active") == "true"
		filter.Active = &active
	default:
		badRequest(w, "active must be true or false")
		return
	}
	if raw := query.Get("limit"); raw != "" {
		limit, err := strconv.Atoi(raw)
		if err != nil || limit < 1 {
			badRequest(w, "limit must be a positive integer")
			return
		}
		filter.Limit = limit
	}
	page, err := h.repo.ListAttributes(r.Context(), userID, filter)
	if page.Items == nil {
		page.Items = []dictionary.Attribute{}
	}
	reply(w, http.StatusOK, page, err)
}

func (h *Handler) getElement(w http.ResponseWriter, r *http.Request) {
	userID, ok := h.userID(w, r)
	if !ok {
		return
	}
	h.writeElement(w, r, http.StatusOK, userID, chi.URLParam(r, "id"))
}

func (h *Handler) writeElement(w http.ResponseWriter, r *http.Request, status int, userID, id string) {
	attribute, err := h.repo.AttributeByID(r.Context(), userID, id)
	if err != nil {
		writeError(w, err)
		return
	}
	versions, err := h.repo.AttributeVersions(r.Context(), userID, id)
	reply(w, status, elementDetail{Attribute: attribute, Versions: versions}, err)
}

func (h *Handler) compareElement(w http.ResponseWriter, r *http.Request) {
	compare(w, r, h.userID, h.repo.AttributeVersions,
		func(v dictionary.AttributeVersion) int { return v.VersionNo }, changedFields)
}

// compare answers with the versions numbered by the from and to parameters and the names of the
// fields that differ between them.
func compare[V any](w http.ResponseWriter, r *http.Request,
	user func(http.ResponseWriter, *http.Request) (string, bool),
	list func(context.Context, string, string) ([]V, error),
	number func(V) int, changed func(a, b V) []string) {
	userID, ok := user(w, r)
	if !ok {
		return
	}
	from, errFrom := strconv.Atoi(r.URL.Query().Get("from"))
	to, errTo := strconv.Atoi(r.URL.Query().Get("to"))
	if errFrom != nil || errTo != nil {
		badRequest(w, "from and to must be version numbers")
		return
	}
	versions, err := list(r.Context(), userID, chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, err)
		return
	}
	i := slices.IndexFunc(versions, func(v V) bool { return number(v) == from })
	j := slices.IndexFunc(versions, func(v V) bool { return number(v) == to })
	if i < 0 || j < 0 {
		notFound(w)
		return
	}
	httpx.WriteJSON(w, http.StatusOK,
		comparison[V]{From: versions[i], To: versions[j], Changed: changed(versions[i], versions[j])})
}

func changedFields(a, b dictionary.AttributeVersion) []string {
	return differing([]field{
		{"name", a.Name == b.Name},
		{"definition", a.Definition == b.Definition},
		{"group_id", a.GroupID == b.GroupID},
		{"unit_id", a.UnitID == b.UnitID},
		{"value_type", a.ValueType == b.ValueType},
		{"min_value", equal(a.MinValue, b.MinValue)},
		{"max_value", equal(a.MaxValue, b.MaxValue)},
		{"time_rule", a.TimeRule == b.TimeRule},
		{"source", a.Source == b.Source},
		{"evidence_required", a.EvidenceRequired == b.EvidenceRequired},
		{"not_confirmed_reason", equal(a.NotConfirmedReason, b.NotConfirmedReason)},
	})
}

// field is one comparable part of a definition.
type field struct {
	name string
	same bool
}

func differing(fields []field) []string {
	changed := []string{}
	for _, f := range fields {
		if !f.same {
			changed = append(changed, f.name)
		}
	}
	return changed
}

func equal[T comparable](a, b *T) bool {
	if a == nil || b == nil {
		return a == b
	}
	return *a == *b
}

func (h *Handler) usedIn(w http.ResponseWriter, r *http.Request) {
	userID, ok := h.userID(w, r)
	if !ok {
		return
	}
	items, err := h.repo.UsedIn(r.Context(), userID, chi.URLParam(r, "id"))
	replyList(w, items, err)
}

func (h *Handler) createElement(w http.ResponseWriter, r *http.Request) {
	userID, ok := h.userID(w, r)
	if !ok {
		return
	}
	var req struct {
		Code       string                         `json:"code"`
		Definition dictionary.AttributeDefinition `json:"definition"`
	}
	if !decode(w, r, maxBodyBytes, &req) {
		return
	}
	id, err := h.repo.CreateAttribute(r.Context(), userID, req.Code, req.Definition)
	if err != nil {
		writeError(w, err)
		return
	}
	h.writeElement(w, r, http.StatusCreated, userID, id)
}

func (h *Handler) addElementVersion(w http.ResponseWriter, r *http.Request) {
	userID, ok := h.userID(w, r)
	if !ok {
		return
	}
	var req struct {
		ExpectedVersionNo int                            `json:"expected_version_no"`
		Definition        dictionary.AttributeDefinition `json:"definition"`
	}
	if !decode(w, r, maxBodyBytes, &req) {
		return
	}
	version, err := h.repo.AddAttributeVersion(r.Context(), userID, chi.URLParam(r, "id"), req.ExpectedVersionNo, req.Definition)
	reply(w, http.StatusCreated, map[string]int{"version_no": version}, err)
}

func (h *Handler) renameElement(w http.ResponseWriter, r *http.Request) {
	userID, ok := h.userID(w, r)
	if !ok {
		return
	}
	var req struct {
		Code string `json:"code"`
	}
	if !decode(w, r, maxBodyBytes, &req) {
		return
	}
	replyNoContent(w, h.repo.RenameAttributeCode(r.Context(), userID, chi.URLParam(r, "id"), req.Code))
}

func (h *Handler) setElementActive(active bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		userID, ok := h.userID(w, r)
		if !ok {
			return
		}
		replyNoContent(w, h.repo.SetAttributeActive(r.Context(), userID, chi.URLParam(r, "id"), active))
	}
}

func (h *Handler) mapItem(w http.ResponseWriter, r *http.Request) {
	userID, ok := h.userID(w, r)
	if !ok {
		return
	}
	var req struct {
		AttributeID string `json:"attribute_id"`
	}
	if !decode(w, r, maxBodyBytes, &req) {
		return
	}
	replyNoContent(w, h.repo.MapItem(r.Context(), userID, chi.URLParam(r, "id"), req.AttributeID))
}
