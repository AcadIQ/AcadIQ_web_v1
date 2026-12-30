package dictionary

// hasCycle reports whether the dependency graph reaches any node from itself.
func hasCycle(graph map[string][]string) bool {
	const visiting, done = 1, 2
	state := make(map[string]int, len(graph))
	var visit func(string) bool
	visit = func(node string) bool {
		switch state[node] {
		case visiting:
			return true
		case done:
			return false
		}
		state[node] = visiting
		for _, next := range graph[node] {
			if visit(next) {
				return true
			}
		}
		state[node] = done
		return false
	}
	for node := range graph {
		if visit(node) {
			return true
		}
	}
	return false
}
