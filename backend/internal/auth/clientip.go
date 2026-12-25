package auth

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"strings"
)

type clientIPContextKey struct{}

// ParseTrustedProxyCIDRs parses a comma-separated list of CIDRs or bare IPs.
func ParseTrustedProxyCIDRs(raw string) ([]*net.IPNet, error) {
	if strings.TrimSpace(raw) == "" {
		return nil, nil
	}

	parts := strings.Split(raw, ",")
	nets := make([]*net.IPNet, 0, len(parts))
	for _, part := range parts {
		entry := strings.TrimSpace(part)
		if entry == "" {
			continue
		}
		if !strings.Contains(entry, "/") {
			ip := net.ParseIP(entry)
			if ip == nil {
				return nil, fmt.Errorf("invalid trusted proxy IP %q", entry)
			}
			bits := 128
			if ip4 := ip.To4(); ip4 != nil {
				ip = ip4
				bits = 32
			}
			nets = append(nets, &net.IPNet{IP: ip, Mask: net.CIDRMask(bits, bits)})
			continue
		}
		_, ipNet, err := net.ParseCIDR(entry)
		if err != nil {
			return nil, fmt.Errorf("invalid trusted proxy CIDR %q: %w", entry, err)
		}
		nets = append(nets, ipNet)
	}
	return nets, nil
}

// ExtractClientIP extracts the client IP using trusted-proxy X-Forwarded-For rules.
// When trustedCIDRs is empty or the immediate peer (RemoteAddr) is not inside
// trustedCIDRs, X-Forwarded-For is ignored completely. When the peer is trusted,
// X-Forwarded-For is walked from right to left to return the rightmost IP not
// inside trustedCIDRs, falling back to RemoteAddr IP.
func ExtractClientIP(r *http.Request, trustedCIDRs []*net.IPNet) string {
	if r == nil {
		return ""
	}

	peerIP := parseIPOrHostPort(r.RemoteAddr)
	if peerIP == nil {
		return ""
	}

	if len(trustedCIDRs) == 0 || !isTrustedIP(peerIP, trustedCIDRs) {
		return peerIP.String()
	}

	xffValues := r.Header.Values("X-Forwarded-For")
	if len(xffValues) == 0 {
		return peerIP.String()
	}

	joined := strings.Join(xffValues, ",")
	hops := strings.Split(joined, ",")
	for i := len(hops) - 1; i >= 0; i-- {
		hop := strings.TrimSpace(hops[i])
		if hop == "" {
			continue
		}
		ip := parseIPOrHostPort(hop)
		if ip == nil {
			// Stop walking on malformed hop to prevent XFF spoofing.
			return peerIP.String()
		}
		if !isTrustedIP(ip, trustedCIDRs) {
			return ip.String()
		}
	}

	return peerIP.String()
}

// ClientIPMiddleware extracts the trusted client IP and stores it in request context.
func ClientIPMiddleware(trustedCIDRs []*net.IPNet) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			ip := ExtractClientIP(r, trustedCIDRs)
			ctx := context.WithValue(r.Context(), clientIPContextKey{}, ip)
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

// VercelClientIPMiddleware stores the client IP that Vercel reports. Use it only when the
// server runs on Vercel, which overwrites this header; anywhere else a client could forge it.
func VercelClientIPMiddleware() func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			ip := ""
			if parsed := parseIPOrHostPort(r.Header.Get("X-Vercel-Forwarded-For")); parsed != nil {
				ip = parsed.String()
			} else {
				ip = ExtractClientIP(r, nil)
			}
			ctx := context.WithValue(r.Context(), clientIPContextKey{}, ip)
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

// ClientIPFromContext retrieves the trusted client IP stored by ClientIPMiddleware.
func ClientIPFromContext(ctx context.Context) (string, bool) {
	ip, ok := ctx.Value(clientIPContextKey{}).(string)
	return ip, ok
}

func parseIPOrHostPort(raw string) net.IP {
	cleaned := strings.TrimSpace(raw)
	if cleaned == "" {
		return nil
	}
	if ip := net.ParseIP(cleaned); ip != nil {
		return ip
	}
	if host, _, err := net.SplitHostPort(cleaned); err == nil {
		return net.ParseIP(strings.TrimSpace(host))
	}
	return nil
}

func isTrustedIP(ip net.IP, trustedCIDRs []*net.IPNet) bool {
	for _, cidr := range trustedCIDRs {
		if cidr != nil && cidr.Contains(ip) {
			return true
		}
	}
	return false
}
