package dictionaryapi

import (
	"net/http"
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
