#!/usr/bin/env python3
"""kb-system/neon-config-template — LIVE PATCH, kept as edits (not as a file).

The ConfigMap holds role password hashes, so it is not stored in git. This
script holds only the settings we change and writes them into whatever
template is live. `helm upgrade neon` (kb-system) REVERTS the template; run
this afterwards.

  neon-config-template-patch.py --check   # exit 1 and list what is missing
  neon-config-template-patch.py           # patch the live template

Order after a helm upgrade (see neon-compute-version-patch.yaml):
  1. kubectl apply --server-side --force-conflicts -f neon-compute-version-patch.yaml
  2. this script (it refuses to run before step 1)
  3. per cluster, render the template and restart the compute:
       kubectl annotate component -n <ns> <cluster>-neon-compute \
         kubeblocks.io/reconcile="$(date -u +%s)" --overwrite
     One cluster at a time; check it before the next.
"""
import json
import re
import subprocess
import sys

NS, NAME = "kb-system", "neon-config-template"

# name -> (value, vartype). Order matters only for entries that get inserted.
WANT = {
    # 2026-12-07: pg_stat_statements is compiled into neon-custom:pg14-1.1.0.
    "shared_preload_libraries": ("neon,pg_stat_statements", "string"),
    # 2026-12-18: chart default is 1MB. With no cache every new connection
    # re-read its catalog pages from the pageserver (PMM opens ~2/s per
    # compute -> ~0.9 MB/s per compute over the overlay, around the clock).
    "shared_buffers": ("128MB", "string"),
    "neon.max_file_cache_size": ("256MB", "string"),
    "neon.file_cache_size_limit": ("256MB", "string"),
}
# A compute on the 1.0.0 image does not start with pg_stat_statements preloaded.
NEEDS_RELEASE = "pg14-1.1.0"

ENTRY = r'(?P<ind>[ \t]*)\{{\s*\n\s*"name": "{name}",\s*\n\s*"value": "(?P<val>[^"]*)",\s*\n\s*"vartype": "[^"]*"\s*\n\s*\}},?\n'


def kubectl(*args, stdin=None):
    return subprocess.run(("kubectl",) + args, input=stdin, text=True,
                          capture_output=True, check=True).stdout


def patch_text(text):
    """Return (new_text, list of changes) for one spec file."""
    changes = []
    anchor = re.search(ENTRY.format(name="shared_buffers"), text)
    if not anchor:
        sys.exit("shared_buffers entry not found: the chart's file layout changed, patch by hand")
    after = "shared_buffers"  # inserted entries go after this one, in WANT order
    for name, (value, vartype) in WANT.items():
        m = re.search(ENTRY.format(name=re.escape(name)), text)
        if m and m.group("val") == value:
            continue
        if m:
            new = m.group(0).replace('"value": "%s"' % m.group("val"), '"value": "%s"' % value)
            text = text.replace(m.group(0), new, 1)
            changes.append("%s: %s -> %s" % (name, m.group("val"), value))
        else:
            # Insert after the previous inserted entry, reusing its formatting.
            a = re.search(ENTRY.format(name=re.escape(after)), text)
            block = (a.group(0)
                     .replace('"%s"' % after, '"%s"' % name)
                     .replace('"value": "%s"' % a.group("val"), '"value": "%s"' % value))
            block = re.sub(r'"vartype": "[^"]*"', '"vartype": "%s"' % vartype, block)
            if not block.rstrip().endswith(","):
                block = block.rstrip("\n") + ",\n"
            text = text.replace(a.group(0), a.group(0) + block, 1)
            after = name
            changes.append("%s: (absent) -> %s" % (name, value))
    json.loads(text)  # the result must still be valid JSON
    return text, changes


def main():
    check = "--check" in sys.argv[1:]
    cm = json.loads(kubectl("-n", NS, "get", "cm", NAME, "-o", "json"))
    out, todo = {}, []
    for key, text in cm["data"].items():
        out[key], changes = patch_text(text)
        todo += ["%s: %s" % (key, c) for c in changes]
    if not todo:
        print("%s/%s already carries every setting" % (NS, NAME))
        return 0
    print("\n".join(todo))
    if check:
        return 1
    releases = kubectl("get", "componentversion", "neon-compute", "-o",
                       "jsonpath={.spec.releases[*].name}").split()
    if NEEDS_RELEASE not in releases:
        sys.exit("ComponentVersion neon-compute lacks %s: apply "
                 "neon-compute-version-patch.yaml first" % NEEDS_RELEASE)
    kubectl("-n", NS, "patch", "cm", NAME, "--type", "merge", "--patch-file", "/dev/stdin",
            stdin=json.dumps({"data": out}))
    print("patched. Now reconcile each compute component, one cluster at a time.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
