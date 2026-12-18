"""CLI: python -m hiring run|pilot|rescore"""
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
    r.add_argument("--no-ai", action="store_true", help="skip resume evaluation (no Anthropic calls)")
    sub.add_parser("rescore", help="re-apply rubric.toml without scraping")
    for p in (r, sub.choices["rescore"]):
        p.add_argument("--config", default=None)
    args = ap.parse_args(argv)

    config = load_config(getattr(args, "config", None))
    secrets = load_secrets()
    if args.cmd == "pilot":
        for o in args.collector:
            k, _, v = o.partition("=")
            config["collectors"][k] = v
        from .pilot import run_pilot
        print(run_pilot(args.csv, config, secrets))
        return 0
    from . import pipeline
    if args.cmd == "run":
        print(pipeline.run_sheet(args.sheet, config, secrets, refresh=args.refresh, use_ai=not args.no_ai))
    else:
        print(pipeline.rescore_all(config))
    return 0


if __name__ == "__main__":
    sys.exit(main())
