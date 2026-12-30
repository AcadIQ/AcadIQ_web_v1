// Package dictionaryapi serves the element registry, data dictionary and college profile.
package dictionaryapi

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/auth"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/dictionary"
	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/httpx"
)

const (
	maxBodyBytes int64 = 64 * 1024
	// A whole framework's mapping list is larger than any other request.
	maxMappingsBytes int64 = 1024 * 1024
)

// Handler serves the dictionary endpoints.
type Handler struct {
	repo dictionary.Repository
}

// NewHandler constructs a dictionary HTTP handler.
func NewHandler(repo dictionary.Repository) *Handler {
	return &Handler{repo: repo}
}

// Routes adds the endpoints to an authenticated router. Reading is for administrators and
// owners (scoped by the repository and the database), writing for administrators.
func (h *Handler) Routes(r chi.Router, checker auth.PermissionChecker) {
	read := r.With(auth.RequirePermission(checker, "read", "element"), auth.RequireRole("admin", "owner"))
	read.Get("/elements", h.listElements)
	read.Get("/elements/{id}", h.getElement)
	read.Get("/elements/{id}/compare", h.compareElement)
	read.Get("/elements/{id}/used-in", h.usedIn)
	read.Get("/formats", h.listFormats)
	read.Get("/units", h.listUnits)
	read.Get("/groups", h.listGroups)
	read.Get("/college-profile", h.getCollegeProfile)

	admin := r.With(auth.RequirePermission(checker, "manage", "element"), auth.RequireRole("admin"))
	admin.Post("/elements", h.createElement)
	admin.Post("/elements/{id}/versions", h.addElementVersion)
	admin.Patch("/elements/{id}/code", h.renameElement)
	admin.Post("/elements/{id}/deactivate", h.setElementActive(false))
	admin.Post("/elements/{id}/reactivate", h.setElementActive(true))

	admin.Post("/units", h.createUnit)
	admin.Patch("/units/{id}", h.updateUnit)
	admin.Post("/groups", h.createGroup)
	admin.Patch("/groups/{id}", h.updateGroup)

	admin.Post("/formats", h.createFormat)
	admin.Patch("/formats/{id}", h.updateFormat)
	admin.Post("/formats/{id}/versions", h.createFormatVersion)
	admin.Get("/format-versions/{id}/tree", h.getTree)
	admin.Post("/format-versions/{id}/nodes", h.createNode)
	admin.Patch("/format-versions/{id}/nodes", h.updateNode)
	admin.Delete("/format-versions/{id}/nodes/{nodeId}", h.deleteNode)
	admin.Put("/format-versions/{id}/mappings", h.saveMappings)
	admin.Post("/format-versions/{id}/publish", h.publishVersion)
	admin.Post("/format-versions/{id}/retire", h.retireVersion)

	admin.Get("/derived-values", h.listDerived)
	admin.Post("/derived-values", h.createDerived)
	admin.Get("/derived-values/{id}/versions", h.listDerivedVersions)
	admin.Get("/derived-values/{id}/compare", h.compareDerived)
	admin.Post("/derived-values/{id}/versions", h.addDerivedVersion)
	admin.Post("/derived-values/{id}/deactivate", h.setDerivedActive(false))
	admin.Post("/derived-values/{id}/reactivate", h.setDerivedActive(true))

	admin.Get("/formulas", h.listFormulas)
	admin.Post("/formulas", h.createFormula)
	admin.Get("/formulas/{id}/versions", h.listFormulaVersions)
	admin.Get("/formulas/{id}/compare", h.compareFormula)
	admin.Post("/formulas/{id}/versions", h.addFormulaVersion)
	admin.Post("/formulas/{id}/deactivate", h.setFormulaActive(false))
	admin.Post("/formulas/{id}/reactivate", h.setFormulaActive(true))

	admin.Put("/college-profile", h.saveCollegeProfile)
	admin.Post("/items/{id}/map", h.mapItem)
}

// userID returns the signed-in user, or answers the request itself.
func (h *Handler) userID(w http.ResponseWriter, r *http.Request) (string, bool) {
	claims, ok := auth.ClaimsFromContext(r.Context())
	if !ok {
		httpx.WriteError(w, http.StatusUnauthorized, "unauthorized", "authentication context missing")
		return "", false
	}
	if h == nil || h.repo == nil {
		httpx.WriteError(w, http.StatusServiceUnavailable, "service_unavailable", "dictionary repository unavailable")
		return "", false
	}
	return claims.UserID, true
}

// writeError sends dictionary errors as they are; anything else goes through the shared mapping,
// which keeps internal text out of the response.
func writeError(w http.ResponseWriter, err error) {
	if apiErr, ok := dictionary.AsError(err); ok {
		httpx.WriteError(w, apiErr.Status, apiErr.Code, apiErr.Message)
		return
	}
	httpx.WriteRepoError(w, err)
}

func badRequest(w http.ResponseWriter, message string) {
	httpx.WriteError(w, http.StatusBadRequest, dictionary.CodeBadRequest, message)
}

func notFound(w http.ResponseWriter) {
	httpx.WriteError(w, http.StatusNotFound, dictionary.CodeNotFound, "That record was not found.")
}

func reply(w http.ResponseWriter, status int, payload any, err error) {
	if err != nil {
		writeError(w, err)
		return
	}
	httpx.WriteJSON(w, status, payload)
}

func replyList[T any](w http.ResponseWriter, items []T, err error) {
	if items == nil {
		items = []T{}
	}
	reply(w, http.StatusOK, map[string]any{"items": items}, err)
}

func replyID(w http.ResponseWriter, status int, id string, err error) {
	reply(w, status, map[string]string{"id": id}, err)
}

func replyNoContent(w http.ResponseWriter, err error) {
	if err != nil {
		writeError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// decode reads one JSON object with only the documented fields. The required keys must be
// present, even as null, so that a replacing update cannot clear a field by leaving it out.
func decode(w http.ResponseWriter, r *http.Request, limit int64, dst any, required ...string) bool {
	raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, limit))
	if err != nil {
		var tooLarge *http.MaxBytesError
		if errors.As(err, &tooLarge) {
			httpx.WriteError(w, http.StatusRequestEntityTooLarge, "payload_too_large", "request body exceeds size limit")
			return false
		}
		badRequest(w, "failed to read request body")
		return false
	}
	const malformed = "request body must be a single valid JSON object with only the documented fields"
	raw = bytes.TrimSpace(raw)
	if len(raw) == 0 || raw[0] != '{' {
		badRequest(w, malformed)
		return false
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		badRequest(w, malformed)
		return false
	}
	var trailing any
	if err := dec.Decode(&trailing); !errors.Is(err, io.EOF) {
		badRequest(w, malformed)
		return false
	}
	if len(required) > 0 {
		var keys map[string]json.RawMessage
		if json.Unmarshal(raw, &keys) != nil {
			badRequest(w, malformed)
			return false
		}
		for _, k := range required {
			if _, ok := keys[k]; !ok {
				badRequest(w, strings.Join(required, ", ")+" are all required")
				return false
			}
		}
	}
	return true
}
