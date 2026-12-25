"""CLI: python -m hiring run|pilot|rescore|pending|ingest|web|bundle"""
from __future__ import annotations

import argparse
import sys

from .config import load_config, load_secrets


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="hiring")
    sub = ap.add_subparsers(dest="cmd", required=True)
    pl = sub.add_parser("pilot", help="compare scraped vs expected numbers for test profiles")
    pl.add_argument("csv")
    pl.add_argument("--collector", action="append", default=[], metavar="PLATFORM=NAME",
                    help="override a platform's collector, e.g. instagram=apify")
    r = sub.add_parser("run", help="full pipeline on a Stage 1 sheet (CSV/XLSX)")
    r.add_argument("sheet")
    r.add_argument("--refresh", action="store_true", help="re-scrape already fetched profiles")
    r.add_argument("--no-ai", action="store_true", help="skip all AI work (no API calls, no assessment files)")
    sub.add_parser("rescore", help="re-apply rubric.toml without scraping")
    sub.add_parser("pending", help="list candidates awaiting AI assessment and their task files")
    sub.add_parser("ingest", help="validate and store answers from assess/done, then re-score")
    bd = sub.add_parser("bundle", help="zip the database, resumes and settings files to move them to another server")
    bd.add_argument("--out", required=True, help="the zip file to write")
    bd.add_argument("--parts", action="store_true",
                    help="split into small zips (data first, then resumes parts of about 25 MB) that upload quickly")
    w = sub.add_parser("web", help="start the web app (default http://127.0.0.1:8600)")
    w.add_argument("--host", default="127.0.0.1")
    w.add_argument("--port", type=int, default=8600)
    w.add_argument("--db", default=None, help="database file (default: config, or HIRING_DB)")
    for p in (r, sub.choices["rescore"], sub.choices["pending"], sub.choices["ingest"]):
        p.add_argument("--config", default=None)
    args = ap.parse_args(argv)

    if args.cmd == "web":
        import uvicorn
        from .web import create_app
        print(f"Grade Capital hiring: http://{args.host}:{args.port}  (Ctrl+C to stop)")
        uvicorn.run(create_app(db_path=args.db), host=args.host, port=args.port, log_level="warning")
        return 0
    config = load_config(getattr(args, "config", None))
    secrets = load_secrets()
    if args.cmd == "bundle":
        import os
        from pathlib import Path
        from .transfer import make_bundle, make_parts
        if args.parts:
            out = Path(args.out)
            stem = out.stem if out.suffix.lower() == ".zip" else out.name
            for path, m in make_parts(out.parent, stem, config=config):
                what = f"{m['candidates']} candidates" if "candidates" in m else f"{m['resumes']} resumes"
                print(f"{path}: {what}, {os.path.getsize(path) / 1e6:.1f} MB")
            print("Upload them in this order on Settings, Move data to this server.")
            return 0
        m = make_bundle(args.out, config)
        print(f"Bundle {args.out}: {m['candidates']} candidates, {m['resumes']} resumes, "
              f"{len(m['files'])} files, {os.path.getsize(args.out) / 1e6:.1f} MB")
        return 0
    if args.cmd == "pilot":
        for o in args.collector:
            k, _, v = o.partition("=")
            config["collectors"][k] = v
        from .pilot import run_pilot
        print(run_pilot(args.csv, config, secrets))
        return 0
    from . import assess, db, pipeline
    if args.cmd == "pending":
        print(assess.pending_report(config))
    elif args.cmd == "ingest":
        print(assess.ingest(db.connect(config["general"]["db_path"]), config).summary())
    elif args.cmd == "run":
        print(pipeline.run_sheet(args.sheet, config, secrets, refresh=args.refresh, use_ai=not args.no_ai))
    else:
        print(pipeline.rescore_all(config))
    return 0


if __name__ == "__main__":
    sys.exit(main())
