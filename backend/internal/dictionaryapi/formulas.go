package dictionaryapi

import (
	"context"
	"net/http"
	"reflect"
	"strings"
	"unicode/utf8"

	"github.com/go-chi/chi/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/dictionary"
)

type derivedRequest struct {
	Definition dictionary.DerivedDefinition  `json:"definition"`
	Inputs     []dictionary.DerivedInputSpec `json:"inputs"`
}

type formulaRequest struct {
	FormatVersionID string                       `json:"format_version_id"`
	Definition      dictionary.FormulaDefinition `json:"definition"`
	Parameters      []dictionary.ParameterSpec   `json:"parameters"`
}

func (h *Handler) listDerived(w http.ResponseWriter, r *http.Request) {
	userID, ok := h.userID(w, r)
	if !ok {
		return
	}
	items, err := h.repo.DerivedValues(r.Context(), userID)
	replyList(w, items, err)
}

func (h *Handler) createDerived(w http.ResponseWriter, r *http.Request) {
	userID, ok := h.userID(w, r)
	if !ok {
		return
	}
	var req struct {
		Code string `json:"code"`
		derivedRequest
	}
	if !decode(w, r, maxBodyBytes, &req, "inputs") {
		return
	}
	id, err := h.repo.SaveDerived(r.Context(), userID, nil, req.Code, 0, req.Definition, req.Inputs)
	replyID(w, http.StatusCreated, id, err)
}

func (h *Handler) addDerivedVersion(w http.ResponseWriter, r *http.Request) {
	userID, ok := h.userID(w, r)
	if !ok {
		return
	}
	var req struct {
		ExpectedVersionNo int `json:"expected_version_no"`
		derivedRequest
	}
	if !decode(w, r, maxBodyBytes, &req, "inputs") {
		return
	}
	id := chi.URLParam(r, "id")
	if id == "" {
		notFound(w)
		return
	}
	saved, err := h.repo.SaveDerived(r.Context(), userID, &id, "", req.ExpectedVersionNo, req.Definition, req.Inputs)
	replyID(w, http.StatusCreated, saved, err)
}

func (h *Handler) setDerivedActive(active bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		userID, ok := h.userID(w, r)
		if !ok {
			return
		}
		replyNoContent(w, h.repo.SetDerivedActive(r.Context(), userID, chi.URLParam(r, "id"), active))
	}
}

func (h *Handler) listFormulas(w http.ResponseWriter, r *http.Request) {
	userID, ok := h.userID(w, r)
	if !ok {
		return
	}
	versionID := r.URL.Query().Get("format_version")
	if versionID == "" || !utf8.ValidString(versionID) || strings.ContainsRune(versionID, 0) {
		badRequest(w, "format_version is required")
		return
	}
	items, err := h.repo.FormulasByFormat(r.Context(), userID, versionID)
	replyList(w, items, err)
}

func (h *Handler) createFormula(w http.ResponseWriter, r *http.Request) {
	userID, ok := h.userID(w, r)
	if !ok {
		return
	}
	var req struct {
		Code string `json:"code"`
		formulaRequest
	}
	if !decode(w, r, maxBodyBytes, &req, "parameters") {
		return
	}
	id, err := h.repo.SaveFormula(r.Context(), userID, req.FormatVersionID, nil, req.Code, 0, req.Definition, req.Parameters)
	replyID(w, http.StatusCreated, id, err)
}

func (h *Handler) addFormulaVersion(w http.ResponseWriter, r *http.Request) {
	userID, ok := h.userID(w, r)
	if !ok {
		return
	}
	var req struct {
		ExpectedVersionNo int `json:"expected_version_no"`
		formulaRequest
	}
	if !decode(w, r, maxBodyBytes, &req, "parameters") {
		return
	}
	id := chi.URLParam(r, "id")
	if id == "" {
		notFound(w)
		return
	}
	saved, err := h.repo.SaveFormula(r.Context(), userID, req.FormatVersionID, &id, "", req.ExpectedVersionNo,
		req.Definition, req.Parameters)
	replyID(w, http.StatusCreated, saved, err)
}

func (h *Handler) setFormulaActive(active bool) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		userID, ok := h.userID(w, r)
		if !ok {
			return
		}
		replyNoContent(w, h.repo.SetFormulaActive(r.Context(), userID, chi.URLParam(r, "id"), active))
	}
}

func derivedVersionNo(v dictionary.DerivedVersion) int { return v.VersionNo }

func (h *Handler) derivedVersions(ctx context.Context, userID, id string) ([]dictionary.DerivedVersion, error) {
	history, err := h.repo.DerivedVersions(ctx, userID, id)
	versions := make([]dictionary.DerivedVersion, len(history))
	for i, d := range history {
		versions[i] = d.Version
	}
	return versions, err
}

func (h *Handler) listDerivedVersions(w http.ResponseWriter, r *http.Request) {
	userID, ok := h.userID(w, r)
	if !ok {
		return
	}
	versions, err := h.derivedVersions(r.Context(), userID, chi.URLParam(r, "id"))
	replyList(w, versions, err)
}

func (h *Handler) compareDerived(w http.ResponseWriter, r *http.Request) {
	compare(w, r, h.userID, h.derivedVersions, derivedVersionNo, func(a, b dictionary.DerivedVersion) []string {
		return differing([]field{
			{"name", a.Name == b.Name},
			{"formula_text", a.FormulaText == b.FormulaText},
			{"unit_id", a.UnitID == b.UnitID},
			{"time_rule", a.TimeRule == b.TimeRule},
			{"not_confirmed_reason", equal(a.NotConfirmedReason, b.NotConfirmedReason)},
			{"inputs", reflect.DeepEqual(a.Inputs, b.Inputs)},
		})
	})
}

func formulaVersionNo(v dictionary.FormulaVersion) int { return v.VersionNo }

func (h *Handler) formulaVersions(ctx context.Context, userID, id string) ([]dictionary.FormulaVersion, error) {
	history, err := h.repo.FormulaVersions(ctx, userID, id)
	versions := make([]dictionary.FormulaVersion, len(history))
	for i, f := range history {
		versions[i] = f.Version
	}
	return versions, err
}

func (h *Handler) listFormulaVersions(w http.ResponseWriter, r *http.Request) {
	userID, ok := h.userID(w, r)
	if !ok {
		return
	}
	versions, err := h.formulaVersions(r.Context(), userID, chi.URLParam(r, "id"))
	replyList(w, versions, err)
}

func (h *Handler) compareFormula(w http.ResponseWriter, r *http.Request) {
	compare(w, r, h.userID, h.formulaVersions, formulaVersionNo, func(a, b dictionary.FormulaVersion) []string {
		return differing([]field{
			{"name", a.Name == b.Name},
			{"result_label", a.ResultLabel == b.ResultLabel},
			{"description", a.Description == b.Description},
			{"formula_text", a.FormulaText == b.FormulaText},
			{"not_confirmed_reason", equal(a.NotConfirmedReason, b.NotConfirmedReason)},
			{"parameters", reflect.DeepEqual(a.Parameters, b.Parameters)},
		})
	})
}
