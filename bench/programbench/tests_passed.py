#!/usr/bin/env python3
"""Passed / total tests of a ProgramBench eval.json. Usage: tests_passed.py <eval.json>..."""
import collections, json, sys

for f in sys.argv[1:]:
    d = json.load(open(f))
    c = collections.Counter(t["status"] for t in d["test_results"])
    print(f"{f}: {c['passed']} passed of {sum(c.values())} {dict(c)} error={d.get('error_code')}")
