package dictionaryapi

import (
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"

	"github.com/AcadIQ/AcadIQ_web_v1/backend/internal/dictionary"
)

func (h *Handler) createFormat(w http.ResponseWriter, r *http.Request) {
	userID, ok := h.userID(w, r)
	if !ok {
		return
	}
	var req struct {
		Code   string `json:"code"`
		Name   string `json:"name"`
		Active *bool  `json:"active"`
	}
	if !decode(w, r, maxBodyBytes, &req) {
		return
	}
	id, err := h.repo.SaveFormat(r.Context(), userID, nil,
		dictionary.FormatInput{Code: req.Code, Name: req.Name, Active: orTrue(req.Active)})
	replyID(w, http.StatusCreated, id, err)
}

// updateFormat changes the name and active flag; the code of a format never changes.
func (h *Handler) updateFormat(w http.ResponseWriter, r *http.Request) {
	userID, ok := h.userID(w, r)
	if !ok {
		return
	}
	var req struct {
		Name   string `json:"name"`
		Active bool   `json:"active"`
	}
	if !decode(w, r, maxBodyBytes, &req, "name", "active") {
		return
	}
	id := chi.URLParam(r, "id")
	if id == "" {
		notFound(w)
		return
	}
	saved, err := h.repo.SaveFormat(r.Context(), userID, &id, dictionary.FormatInput{Name: req.Name, Active: req.Active})
	replyID(w, http.StatusOK, saved, err)
}

func (h *Handler) createFormatVersion(w http.ResponseWriter, r *http.Request) {
	userID, ok := h.userID(w, r)
	if !ok {
		return
	}
	var req struct {
		Edition         string  `json:"edition"`
		CollegeCategory string  `json:"college_category"`
		CopyFrom        *string `json:"copy_from"`
	}
	if !decode(w, r, maxBodyBytes, &req) {
		return
	}
	id, err := h.repo.CreateFormatVersion(r.Context(), userID, chi.URLParam(r, "id"), req.Edition, req.CollegeCategory, req.CopyFrom)
	replyID(w, http.StatusCreated, id, err)
}

// getTree also returns the mappings, which an editor needs because saving replaces the list.
func (h *Handler) getTree(w http.ResponseWriter, r *http.Request) {
	userID, ok := h.userID(w, r)
	if !ok {
		return
	}
	versionID := chi.URLParam(r, "id")
	nodes, err := h.repo.FrameworkTree(r.Context(), userID, versionID)
	if err != nil {
		writeError(w, err)
		return
	}
	mappings, err := h.repo.Mappings(r.Context(), userID, versionID)
	if nodes == nil {
		nodes = []dictionary.Node{}
	}
	if mappings == nil {
		mappings = []dictionary.Mapping{}
	}
	reply(w, http.StatusOK, map[string]any{"items": nodes, "mappings": mappings}, err)
}

func (h *Handler) createNode(w http.ResponseWriter, r *http.Request) {
	userID, ok := h.userID(w, r)
	if !ok {
		return
	}
	var req dictionary.NodeInput
	if !decode(w, r, maxBodyBytes, &req) {
		return
	}
	id, err := h.repo.SaveNode(r.Context(), userID, chi.URLParam(r, "id"), nil, req)
	replyID(w, http.StatusCreated, id, err)
}

// updateNode replaces a node, so every field must be sent.
func (h *Handler) updateNode(w http.ResponseWriter, r *http.Request) {
	userID, ok := h.userID(w, r)
	if !ok {
		return
	}
	var req struct {
		ID string `json:"id"`
		dictionary.NodeInput
	}
	if !decode(w, r, maxBodyBytes, &req, "id", "parent_id", "level", "code", "title", "marks", "weight",
		"metric_type", "sort_order", "not_confirmed_reason") {
		return
	}
	if req.ID == "" {
		badRequest(w, "id is required")
		return
	}
	id, err := h.repo.SaveNode(r.Context(), userID, chi.URLParam(r, "id"), &req.ID, req.NodeInput)
	replyID(w, http.StatusOK, id, err)
}

func (h *Handler) deleteNode(w http.ResponseWriter, r *http.Request) {
	userID, ok := h.userID(w, r)
	if !ok {
		return
	}
	// The repository takes only the node, so check here that it belongs to the version in the path.
	nodes, err := h.repo.FrameworkTree(r.Context(), userID, chi.URLParam(r, "id"))
	if err != nil {
		writeError(w, err)
		return
	}
	nodeID := chi.URLParam(r, "nodeId")
	if !containsNode(nodes, nodeID) {
		notFound(w)
		return
	}
	replyNoContent(w, h.repo.DeleteDraftNode(r.Context(), userID, nodeID))
}

func containsNode(nodes []dictionary.Node, id string) bool {
	for _, n := range nodes {
		if strings.EqualFold(n.ID, id) || containsNode(n.Children, id) {
			return true
		}
	}
	return false
}

func (h *Handler) saveMappings(w http.ResponseWriter, r *http.Request) {
	userID, ok := h.userID(w, r)
	if !ok {
		return
	}
	var req struct {
		Mappings []dictionary.MappingSpec `json:"mappings"`
	}
	if !decode(w, r, maxMappingsBytes, &req) {
		return
	}
	// The list is replaced, so only an explicit [] may empty it.
	if req.Mappings == nil {
		badRequest(w, "mappings is required")
		return
	}
	count, err := h.repo.SaveMappings(r.Context(), userID, chi.URLParam(r, "id"), req.Mappings)
	reply(w, http.StatusOK, map[string]int{"count": count}, err)
}

func (h *Handler) publishVersion(w http.ResponseWriter, r *http.Request) {
	userID, ok := h.userID(w, r)
	if !ok {
		return
	}
	var req struct {
		MakeCurrent bool `json:"make_current"`
	}
	if !decode(w, r, maxBodyBytes, &req, "make_current") {
		return
	}
	replyNoContent(w, h.repo.PublishFormatVersion(r.Context(), userID, chi.URLParam(r, "id"), req.MakeCurrent))
}

func (h *Handler) retireVersion(w http.ResponseWriter, r *http.Request) {
	userID, ok := h.userID(w, r)
	if !ok {
		return
	}
	replyNoContent(w, h.repo.RetireFormatVersion(r.Context(), userID, chi.URLParam(r, "id")))
}
