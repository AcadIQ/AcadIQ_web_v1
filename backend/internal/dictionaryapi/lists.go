package dictionaryapi

import (
	"net/http"

	"github.com/go-chi/chi/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/dictionary"
)

func (h *Handler) listUnits(w http.ResponseWriter, r *http.Request) {
	userID, ok := h.userID(w, r)
	if !ok {
		return
	}
	items, err := h.repo.Units(r.Context(), userID)
	replyList(w, items, err)
}

func (h *Handler) listGroups(w http.ResponseWriter, r *http.Request) {
	userID, ok := h.userID(w, r)
	if !ok {
		return
	}
	items, err := h.repo.Groups(r.Context(), userID)
	replyList(w, items, err)
}

func (h *Handler) listFormats(w http.ResponseWriter, r *http.Request) {
	userID, ok := h.userID(w, r)
	if !ok {
		return
	}
	items, err := h.repo.Formats(r.Context(), userID)
	replyList(w, items, err)
}

type unitRequest struct {
	Code        string `json:"code"`
	DerivedOnly bool   `json:"derived_only"`
	Active      *bool  `json:"active"`
}

type groupRequest struct {
	Name      string `json:"name"`
	SortOrder int    `json:"sort_order"`
	Active    *bool  `json:"active"`
}

// orTrue makes a new record active unless the request says otherwise.
func orTrue(v *bool) bool { return v == nil || *v }

func (h *Handler) createUnit(w http.ResponseWriter, r *http.Request) {
	h.saveUnit(w, r, nil, http.StatusCreated)
}

func (h *Handler) updateUnit(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	h.saveUnit(w, r, &id, http.StatusOK, "code", "derived_only", "active")
}

func (h *Handler) saveUnit(w http.ResponseWriter, r *http.Request, id *string, status int, required ...string) {
	userID, ok := h.userID(w, r)
	if !ok {
		return
	}
	var req unitRequest
	if !decode(w, r, maxBodyBytes, &req, required...) {
		return
	}
	saved, err := h.repo.SaveUnit(r.Context(), userID, id,
		dictionary.UnitInput{Code: req.Code, DerivedOnly: req.DerivedOnly, Active: orTrue(req.Active)})
	replyID(w, status, saved, err)
}

func (h *Handler) createGroup(w http.ResponseWriter, r *http.Request) {
	h.saveGroup(w, r, nil, http.StatusCreated)
}

func (h *Handler) updateGroup(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	h.saveGroup(w, r, &id, http.StatusOK, "name", "sort_order", "active")
}

func (h *Handler) saveGroup(w http.ResponseWriter, r *http.Request, id *string, status int, required ...string) {
	userID, ok := h.userID(w, r)
	if !ok {
		return
	}
	var req groupRequest
	if !decode(w, r, maxBodyBytes, &req, required...) {
		return
	}
	saved, err := h.repo.SaveGroup(r.Context(), userID, id,
		dictionary.GroupInput{Name: req.Name, SortOrder: req.SortOrder, Active: orTrue(req.Active)})
	replyID(w, status, saved, err)
}

func (h *Handler) getCollegeProfile(w http.ResponseWriter, r *http.Request) {
	userID, ok := h.userID(w, r)
	if !ok {
		return
	}
	profile, err := h.repo.CollegeProfile(r.Context(), userID)
	reply(w, http.StatusOK, profile, err)
}

func (h *Handler) saveCollegeProfile(w http.ResponseWriter, r *http.Request) {
	userID, ok := h.userID(w, r)
	if !ok {
		return
	}
	var req dictionary.CollegeProfileInput
	if !decode(w, r, maxBodyBytes, &req, "name", "aishe_code", "address", "category") {
		return
	}
	if err := h.repo.SaveCollegeProfile(r.Context(), userID, req); err != nil {
		writeError(w, err)
		return
	}
	profile, err := h.repo.CollegeProfile(r.Context(), userID)
	reply(w, http.StatusOK, profile, err)
}
