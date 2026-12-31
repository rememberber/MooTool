#!/usr/bin/env python3
"""Compare exact resolved component and artifact inventories to an audited platform baseline."""
import argparse
import json
from pathlib import Path

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--platform",required=True)
    parser.add_argument("--actual",type=Path,default=Path("composeApp/build/reports/native-provenance/runtime-inventory.json"))
    parser.add_argument("--allow-new-platform",action="store_true")
    args=parser.parse_args()
    expected=Path("gradle/runtime-inventory")/(args.platform+".json")
    actual=json.loads(args.actual.read_text())
    assert actual["components"] and actual["artifacts"]
    assert all(len(a["sha256"]) == 64 and a["bytes"]>0 for a in actual["artifacts"])
    if expected.is_file():
        baseline=json.loads(expected.read_text())
        if actual!=baseline:
            raise SystemExit("Resolved runtime differs from audited platform baseline")
        print("Audited platform inventory matches exact runtime artifact hashes")
    elif args.allow_new_platform:
        print("New platform candidate evidence only; not an audited platform baseline")
    else:
        raise SystemExit("No audited inventory for this platform")
if __name__=="__main__":
    main()
