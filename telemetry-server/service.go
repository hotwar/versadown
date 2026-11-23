package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"strconv"
	"time"
)

const (
	eventsPath = "/api/v1/usage/events"
	deletePath = "/api/v1/usage/delete"
	healthPath = "/healthz"
)

type service struct {
	store         store
	disableIngest bool
	eventSlots    chan struct{}
	controlSlots  chan struct{}
}

func newService(s store, disableIngest bool) service {
	return service{
		store: s, disableIngest: disableIngest,
		eventSlots: make(chan struct{}, 12), controlSlots: make(chan struct{}, 4),
	}
}

func (s service) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if r.URL.RawQuery != "" || r.URL.ForceQuery {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	switch r.URL.EscapedPath() {
	case eventsPath, deletePath:
		if r.Method != http.MethodPost {
			w.Header().Set("Allow", http.MethodPost)
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
	case healthPath:
		if r.Method != http.MethodGet {
			w.Header().Set("Allow", http.MethodGet)
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
	default:
		w.WriteHeader(http.StatusNotFound)
		return
	}
	slots := s.controlSlots
	if r.URL.Path == eventsPath {
		slots = s.eventSlots
	}
	select {
	case slots <- struct{}{}:
		defer func() { <-slots }()
	default:
		w.Header().Set("Retry-After", "5")
		w.WriteHeader(http.StatusTooManyRequests)
		return
	}

	ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
	defer cancel()
	var err error
	switch r.URL.Path {
	case healthPath:
		err = s.store.db.PingContext(ctx)
	case eventsPath:
		if s.disableIngest {
			w.Header().Set("Retry-After", "3600")
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		var batch submission
		if status := readJSON(w, r, &batch); status != 0 {
			w.WriteHeader(status)
			return
		}
		if !batch.valid() {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		err = s.store.ingest(ctx, batch)
	case deletePath:
		var id identity
		if status := readJSON(w, r, &id); status != 0 {
			w.WriteHeader(status)
			return
		}
		if !id.valid() {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		err = s.store.erase(ctx, id)
	}
	switch {
	case err == nil:
		w.WriteHeader(http.StatusNoContent)
	case errors.Is(err, errInvalidProof):
		w.WriteHeader(http.StatusForbidden)
	case errors.Is(err, errRevoked):
		w.WriteHeader(http.StatusGone)
	default:
		w.Header().Set("Retry-After", "30")
		w.WriteHeader(http.StatusServiceUnavailable)
	}
}

func serve(ctx context.Context, s store, address string, disableIngest bool) error {
	host, port, err := net.SplitHostPort(address)
	ip := net.ParseIP(host)
	portNumber, portErr := strconv.ParseUint(port, 10, 16)
	if err != nil || ip == nil || !ip.IsLoopback() || portErr != nil || portNumber == 0 {
		return errors.New("listener must be a numeric loopback IP and a nonzero port")
	}

	runSweep := func() error {
		sweepCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
		defer cancel()
		return s.prune(sweepCtx)
	}
	if err := runSweep(); err != nil {
		return fmt.Errorf("startup retention sweep: %w", err)
	}

	listener, err := net.Listen("tcp", address)
	if err != nil {
		return err
	}
	defer listener.Close()
	srv := &http.Server{
		Handler:           newService(s, disableIngest),
		ReadHeaderTimeout: 3 * time.Second,
		ReadTimeout:       5 * time.Second,
		WriteTimeout:      10 * time.Second,
		IdleTimeout:       20 * time.Second,
		MaxHeaderBytes:    8 * 1024,
		// A panic or malformed internal HTTP message must not expose a connection address.
		ErrorLog: log.New(io.Discard, "", 0),
	}
	ticker := time.NewTicker(time.Hour)
	defer ticker.Stop()
	maintenanceCtx, stopMaintenance := context.WithCancel(ctx)
	defer stopMaintenance()
	maintenanceDone := make(chan struct{})
	go func() {
		defer close(maintenanceDone)
		for {
			select {
			case <-maintenanceCtx.Done():
				return
			case <-ticker.C:
				if err := runSweep(); err != nil && ctx.Err() == nil {
					log.Print("retention sweep failed")
				}
			}
		}
	}()

	serverDone := make(chan error, 1)
	go func() { serverDone <- srv.Serve(listener) }()
	log.Print("VD usage statistics service ready")
	select {
	case err := <-serverDone:
		stopMaintenance()
		<-maintenanceDone
		return err
	case <-ctx.Done():
		stopMaintenance()
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		err := srv.Shutdown(shutdownCtx)
		<-maintenanceDone
		return err
	}
}
