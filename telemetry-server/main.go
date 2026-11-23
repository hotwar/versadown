package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"os"
	"os/signal"
	"syscall"
	"time"
)

const defaultDatabase = "/var/lib/vd-telemetry/usage.db"

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if err := run(ctx, os.Args[1:], os.Stdin, os.Stdout, os.Stderr); err != nil && !errors.Is(err, flag.ErrHelp) {
		log.Print(err)
		os.Exit(1)
	}
}

func run(ctx context.Context, args []string, in io.Reader, out, stderr io.Writer) error {
	if len(args) == 0 {
		return errors.New("usage: vd-telemetry <serve|report|export-installation> [options]")
	}
	flags := flag.NewFlagSet(args[0], flag.ContinueOnError)
	flags.SetOutput(stderr)
	dbPath := flags.String("db", defaultDatabase, "SQLite database path")

	switch args[0] {
	case "serve":
		address := flags.String("listen", "127.0.0.1:8787", "numeric loopback address")
		disableIngest := flags.Bool("disable-ingest", false, "temporarily suspend events while continuing to accept erasure requests")
		if err := parseFlags(flags, args[1:]); err != nil {
			return err
		}
		db, err := openDatabase(ctx, *dbPath, false)
		if err != nil {
			return fmt.Errorf("open service database: %w", err)
		}
		defer db.Close()
		return serve(ctx, store{db: db, now: time.Now}, *address, *disableIngest)

	case "report":
		now := time.Now().UTC()
		from := flags.String("from", now.AddDate(0, 0, -7).Format(dateLayout), "first event or cohort day (UTC, inclusive)")
		to := flags.String("to", now.AddDate(0, 0, -1).Format(dateLayout), "last event or cohort day (UTC, inclusive)")
		group := flags.String("group", "", "comma-separated dimensions: day,os,version,category")
		format := flags.String("format", "summary", "summary or csv")
		if err := parseFlags(flags, args[1:]); err != nil {
			return err
		}
		options, err := reportOptionsFromFlags(*from, *to, *group, *format, now)
		if err != nil {
			return err
		}
		ctx, cancel := context.WithTimeout(ctx, 45*time.Second)
		defer cancel()
		db, err := openDatabase(ctx, *dbPath, true)
		if err != nil {
			return fmt.Errorf("open report database: %w", err)
		}
		defer db.Close()
		return writeReport(ctx, db, out, options)

	case "export-installation":
		if err := parseFlags(flags, args[1:]); err != nil {
			return err
		}
		return exportInstallation(ctx, *dbPath, in, out)
	default:
		return errors.New("usage: vd-telemetry <serve|report|export-installation> [options]")
	}
}

func parseFlags(flags *flag.FlagSet, args []string) error {
	if err := flags.Parse(args); err != nil {
		return err
	}
	if flags.NArg() != 0 {
		return errors.New("unexpected positional arguments")
	}
	return nil
}
