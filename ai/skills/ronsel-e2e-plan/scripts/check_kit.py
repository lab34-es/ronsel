#!/usr/bin/env python3
"""Mechanical checks for a prompt kit written by the ronsel-e2e-plan skill.

usage: check_kit.py <prompts-dir> <code-dir>

    <prompts-dir>  the folder holding 01-setup-base.md, flow-catalogue.md, ...
    <code-dir>     the system under test

FAIL lines are defects in the kit and make the exit code 1:
  - a phase file or the catalogue is missing;
  - a template slot (<<...>>) was left in a file;
  - the progress table and the catalogue entries disagree;
  - a prompt names a phase file (prompts/NN-name.md) that is not there.

Only the phase files (NN-name.md) and flow-catalogue.md are read. Batch records
that later sessions add to the folder are left alone.

CHECK lines are for whoever wrote the kit to resolve, and do not fail:
  - a file path cited in the kit that was not found;
  - a `Class::method` or `file.ext::function` reference whose member was not found;
  - a count of flows or batches in the prose that disagrees with the catalogue;
  - a "flow N" or "batch N" beyond what the catalogue holds;
  - a URL whose host is not local, a placeholder or public documentation;
  - a line that looks like it carries a secret's value.
"""
import os
import re
import subprocess
import sys

REQUIRED = ["01-setup-base.md", "02-implement-batch.md", "03-audit-batch.md", "flow-catalogue.md"]
STATUSES = {"todo", "done", "partial", "blocked"}
ENTRY_PARTS = ["Entry points", "Cover", "Read"]
SKIP_DIRS = {".git", "node_modules", "vendor", "dist", "build", "target", ".venv", "venv", "__pycache__", ".snapshots"}
SOURCE_EXT = {
    ".php", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".py", ".rb", ".go", ".java", ".kt", ".cs",
    ".rs", ".c", ".cc", ".cpp", ".h", ".hpp", ".swift", ".scala", ".ex", ".exs", ".clj", ".sql",
    ".vue", ".svelte", ".sh", ".pl", ".lua", ".dart", ".groovy",
}
MAX_BYTES = 2_000_000
# Hosts a kit may name: the machine itself, Ronsel's documentation, public package pages.
KNOWN_HOSTS = {
    "localhost", "0.0.0.0", "host.docker.internal", "ronsel.lab34.es",
    "github.com", "npmjs.com", "www.npmjs.com", "registry.npmjs.org",
}
PLACEHOLDER_TLDS = (".test", ".example", ".invalid", ".localhost", ".local")
URL = re.compile(
    r"(?i)\b(?:https?|wss?|mysql|mariadb|postgres(?:ql)?|redis|amqps?|mqtts?|mongodb(?:\+srv)?|s?ftp|tcp)"
    r"://([^\s/`'\"<>)\]|,]+)"
)

fails, checks = [], []


def fail(msg):
    fails.append(msg)


def check(msg):
    checks.append(msg)


def read(path):
    with open(path, encoding="utf-8", errors="ignore") as fh:
        return fh.read()


def code_files(code_dir):
    """Tracked files when the code is a git repository, a filtered walk otherwise."""
    try:
        out = subprocess.run(
            ["git", "-C", code_dir, "ls-files"], capture_output=True, text=True, timeout=60
        )
        if out.returncode == 0 and out.stdout.strip():
            return [os.path.join(code_dir, p) for p in out.stdout.splitlines()]
    except (OSError, subprocess.SubprocessError):
        pass
    found = []
    for root, dirs, files in os.walk(code_dir):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
        found.extend(os.path.join(root, f) for f in files)
    return found


def check_slots(name, text):
    for number, line in enumerate(text.splitlines(), 1):
        if re.search(r"<<[^\n]*?>>", line):
            fail(f"{name}:{number}: a template slot was left in: {line.strip()[:90]}")


def check_catalogue(text):
    rows, entries = {}, {}
    batch_of_entry, batch_names, parts = {}, {}, {}
    current_batch, current_entry = None, None
    for line in text.splitlines():
        row = re.match(r"^\|\s*(\d+)\s*\|\s*(.+?)\s*\|\s*(\d+)\s*\|\s*([A-Za-z]+)\s*\|", line)
        if row:
            number = int(row.group(1))
            if number in rows:
                fail(f"flow-catalogue.md: flow {number} has two rows in the progress table")
            rows[number] = (row.group(2).strip(), int(row.group(3)), row.group(4).lower())
            continue
        batch = re.match(r"^## Batch (\d+)\s*(?::\s*(.*))?$", line)
        if batch:
            current_batch, current_entry = int(batch.group(1)), None
            batch_names[current_batch] = (batch.group(2) or "").strip()
            continue
        entry = re.match(r"^### (\d+)\.\s+(.+?)\s*$", line)
        if entry:
            current_entry = int(entry.group(1))
            if current_entry in entries:
                fail(f"flow-catalogue.md: flow {current_entry} has two entries")
            entries[current_entry] = entry.group(2).strip()
            batch_of_entry[current_entry] = current_batch
            parts[current_entry] = set()
            continue
        if line.startswith("## "):
            current_entry = None
        part = re.match(r"^- \*\*(.+?):\*\*", line)
        if part and current_entry is not None:
            parts[current_entry].add(part.group(1))

    if not entries:
        fail("flow-catalogue.md: no entries found (headings of the form '### 1. Name')")
        return None
    if not rows:
        fail("flow-catalogue.md: no progress table rows found ('| 1 | Name | 1 | todo | | |')")
        return None

    expected = list(range(1, len(entries) + 1))
    if sorted(entries) != expected:
        fail(f"flow-catalogue.md: entries are not numbered 1 to {len(entries)} without gaps")
    if sorted(rows) != sorted(entries):
        only_rows = sorted(set(rows) - set(entries))
        only_entries = sorted(set(entries) - set(rows))
        if only_rows:
            fail(f"flow-catalogue.md: in the progress table but without an entry: {only_rows}")
        if only_entries:
            fail(f"flow-catalogue.md: entries missing from the progress table: {only_entries}")

    sizes = {}
    for number in sorted(entries):
        title = entries[number]
        if batch_of_entry[number] is None:
            fail(f"flow-catalogue.md: entry {number} is not under a '## Batch N' heading")
        else:
            sizes[batch_of_entry[number]] = sizes.get(batch_of_entry[number], 0) + 1
        if number in rows:
            row_title, row_batch, status = rows[number]
            if row_title != title:
                fail(f"flow-catalogue.md: flow {number} is '{row_title}' in the table and '{title}' in its heading")
            if batch_of_entry[number] is not None and row_batch != batch_of_entry[number]:
                fail(f"flow-catalogue.md: flow {number} is in batch {row_batch} in the table and under batch {batch_of_entry[number]}")
            if status not in STATUSES:
                fail(f"flow-catalogue.md: flow {number} has status '{status}'")
        missing = [p for p in ENTRY_PARTS if p not in parts[number]]
        if missing:
            fail(f"flow-catalogue.md: entry {number} has no {', '.join(missing)}")

    batches = sorted(sizes)
    if batches != list(range(1, len(batches) + 1)):
        fail(f"flow-catalogue.md: batches are numbered {batches}")
    unnamed = [b for b in batches if not batch_names.get(b)]
    if unnamed:
        check(f"flow-catalogue.md: batches without a theme in their heading: {unnamed}")
    print(f"catalogue: {len(entries)} flows in {len(batches)} batches, sizes {[sizes[b] for b in batches]}")
    return len(entries), [sizes[b] for b in batches]


def check_counts(name, text, flows, sizes):
    """Numbers in the prose that the catalogue does not bear out."""
    batches = len(sizes)
    seen = set()

    def note(number, message):
        if message not in seen:
            seen.add(message)
            check(f"{name}:{number}: {message}")

    for number, line in enumerate(text.splitlines(), 1):
        for match in re.finditer(r"\b(\d+)\s+flows\b", line):
            count = int(match.group(1))
            if count != flows and count not in sizes:
                note(number, f"says '{match.group(0)}'; the catalogue has {flows}, in batches of {sorted(set(sizes))}")
        for match in re.finditer(r"\b(\d+)\s+batches\b", line):
            if int(match.group(1)) != batches:
                note(number, f"says '{match.group(0)}'; the catalogue has {batches}")
        for match in re.finditer(r"\bbatches of (\d+)\b", line):
            if int(match.group(1)) not in sizes:
                note(number, f"says '{match.group(0)}'; the catalogue's batches hold {sorted(set(sizes))}")
        for match in re.finditer(r"\b[Ff]lows? (\d+)\b", line):
            if int(match.group(1)) > flows:
                note(number, f"names '{match.group(0)}'; the catalogue ends at flow {flows}")
        for match in re.finditer(r"\b[Bb]atch(?:es)? (\d+)\b", line):
            if int(match.group(1)) > batches:
                note(number, f"names '{match.group(0)}'; the catalogue ends at batch {batches}")


def host_is_expected(host):
    host = host.rsplit("@", 1)[-1].lower()
    if host.startswith("["):
        return True
    host = host.split(":", 1)[0].rstrip(".")
    if not host or re.search(r"[{}$%*]", host):
        return True  # a placeholder, not a host
    if host in KNOWN_HOSTS or host.startswith("127."):
        return True
    if "." not in host:
        return True  # a service name inside the stack
    if host.endswith(PLACEHOLDER_TLDS):
        return True
    return bool(re.search(r"(^|\.)example\.(com|org|net)$", host))


def check_urls(name, text):
    seen = set()
    for number, line in enumerate(text.splitlines(), 1):
        for match in URL.finditer(line):
            host = match.group(1)
            if host in seen or host_is_expected(host):
                continue
            seen.add(host)
            check(f"{name}:{number}: URL with the host '{host}'; a kit names the setting, not the host, unless this is public documentation")


def check_phase_references(name, text, prompts_dir):
    for ref in sorted(set(re.findall(r"prompts/(\d\d-[a-z0-9-]+\.md|flow-catalogue\.md)\b", text))):
        if not os.path.exists(os.path.join(prompts_dir, ref)):
            fail(f"{name}: names `{ref}`, which is not in the prompts folder")


def backticked(text):
    return re.findall(r"`([^`\n]+)`", text)


def in_a_neighbour(relative, code_dir):
    """True when a sibling folder of the code holds the path: a frontend, a client."""
    parent = os.path.dirname(code_dir)
    try:
        siblings = os.listdir(parent)
    except OSError:
        return False
    return any(os.path.exists(os.path.join(parent, s, relative)) for s in siblings)


def check_paths(name, text, bases, anchors, suite_prefix):
    seen = set()
    for token in backticked(text):
        token = token.strip()
        if "::" in token:
            token = token.split("::", 1)[0]
        if token in seen or not token:
            continue
        seen.add(token)
        if re.search(r"[\s<>*{}$|=,;()\[\]]", token) or "://" in token or token.startswith("-"):
            continue
        if "/" not in token:
            continue
        is_dir = token.endswith("/")
        if not is_dir and not re.search(r"\.[A-Za-z0-9]{1,6}$", token):
            continue
        if token.startswith("~"):
            if not os.path.exists(os.path.expanduser(token)):
                check(f"{name}: path not found: {token}")
            continue
        if os.path.isabs(token):
            # `/flights/export.csv` is a route. Only a token whose first
            # segment exists at the root of the filesystem is taken as a file.
            root = os.sep + token.strip("/").split("/", 1)[0]
            if os.path.exists(root) and not os.path.exists(token):
                check(f"{name}: path not found: {token}")
            continue
        clean = token[2:] if token.startswith("./") else token
        # Whatever lies inside the suite directory is for a later phase to create.
        if suite_prefix and (clean + "/").startswith(suite_prefix):
            continue
        if any(os.path.exists(os.path.normpath(os.path.join(base, clean))) for base in bases):
            continue
        if in_a_neighbour(clean, bases[0]):
            continue
        first = clean.split("/", 1)[0]
        # Only paths that ought to resolve: a neighbour, or something under a
        # folder that exists. Anything else is for a later phase to create.
        if first == ".." or any(os.path.exists(os.path.join(anchor, first)) for anchor in anchors):
            check(f"{name}: path not found: {token}")


def collect_members(text):
    """(owner, member) pairs from `Owner::member` and `path/file.ext::member`."""
    pairs = set()
    for token in backticked(text):
        match = re.match(r"^([A-Za-z_][\w./\\-]*)::\$?([A-Za-z_]\w*)(?:\(\))?$", token.strip())
        if match:
            pairs.add((match.group(1), match.group(2)))
    return pairs


def check_members(pairs, code_dir):
    if not pairs:
        return
    files = code_files(code_dir)
    by_stem, by_name = {}, {}
    for path in files:
        base = os.path.basename(path)
        by_name.setdefault(base, []).append(path)
        by_stem.setdefault(os.path.splitext(base)[0], []).append(path)

    cache = {}

    def content(path):
        if path not in cache:
            try:
                cache[path] = read(path) if os.path.getsize(path) <= MAX_BYTES else ""
            except OSError:
                cache[path] = ""
        return cache[path]

    unresolved = set()
    for owner, member in sorted(pairs):
        word = re.compile(r"\b" + re.escape(member) + r"\b")
        candidates = []
        if "\\" in owner:
            # A namespaced class: App\Jobs\SendMail is looked up as SendMail.*
            candidates = by_stem.get(owner.rsplit("\\", 1)[1], [])
        elif "/" in owner:
            full = os.path.join(code_dir, owner)
            if os.path.isfile(full):
                candidates = [full]
            else:
                tail = "/" + owner
                candidates = [p for p in by_name.get(os.path.basename(owner), []) if p.endswith(tail)]
                if not candidates and not in_a_neighbour(owner, code_dir):
                    check(f"reference `{owner}::{member}`: file not found: {owner}")
                    continue
                if not candidates:
                    continue
        else:
            candidates = by_name.get(owner) or by_stem.get(owner) or by_stem.get(owner.split(".")[-1], [])
        if candidates:
            if not any(word.search(content(p)) for p in candidates):
                check(f"reference `{owner}::{member}`: no '{member}' in {os.path.relpath(candidates[0], code_dir)}")
        else:
            unresolved.add((owner, member))

    if unresolved:
        # No file carries the owner's name. Accept the reference when one
        # source file mentions both the owner and the member: a class kept in
        # a file named after something else.
        def words(pair):
            owner_word = re.split(r"[.\\/]", pair[0])[-1]
            return (
                owner_word,
                re.compile(r"\b" + re.escape(owner_word) + r"\b"),
                re.compile(r"\b" + re.escape(pair[1]) + r"\b"),
            )

        patterns = {pair: words(pair) for pair in unresolved}
        remaining = set(unresolved)
        for path in files:
            if not remaining:
                break
            if os.path.splitext(path)[1].lower() not in SOURCE_EXT:
                continue
            text = content(path)
            if not text:
                continue
            for pair in list(remaining):
                _, owner_re, member_re = patterns[pair]
                if member_re.search(text) and owner_re.search(text):
                    remaining.discard(pair)
        for owner, member in sorted(remaining):
            owner_word = patterns[(owner, member)][0]
            check(
                f"reference `{owner}::{member}`: no file named {owner_word}.*, "
                f"and no source file mentions both '{owner_word}' and '{member}'"
            )


def check_secrets(name, text):
    assignment = re.compile(
        r"(?i)\b[\w.]*(?:password|passwd|secret|token|api[_-]?key|access[_-]?key)[\w.]*\s*=\s*['\"]?([^\s'\"`<]{8,})"
    )

    def assigned(line):
        # A value, not code: `token = request.header('X')` and `PASSWORD=changeme`
        # are not what this is after.
        for match in assignment.finditer(line):
            value = match.group(1)
            if re.search(r"[(){}\[\]$]|::|->", value):
                continue
            if re.search(r"\d", value) and re.search(r"[A-Za-z]", value):
                return True
        return False

    blob = re.compile(
        r"\b[A-Fa-f0-9]{40,}\b|\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}|\bAKIA[0-9A-Z]{16}\b"
        r"|\bsk_(?:live|test)_[A-Za-z0-9]{16,}|-----BEGIN [A-Z ]*PRIVATE KEY-----"
    )
    for number, line in enumerate(text.splitlines(), 1):
        if assigned(line) or blob.search(line):
            check(f"{name}:{number}: looks like a secret's value; name the variable instead")


def main():
    if len(sys.argv) != 3:
        print(__doc__)
        return 2
    prompts_dir = os.path.abspath(sys.argv[1])
    code_dir = os.path.abspath(sys.argv[2])
    if not os.path.isdir(prompts_dir):
        print(f"not a directory: {prompts_dir}")
        return 2
    if not os.path.isdir(code_dir):
        print(f"not a directory: {code_dir}")
        return 2

    suite_dir = os.path.dirname(prompts_dir)
    session_dir = os.path.dirname(os.path.dirname(suite_dir))
    bases = [code_dir, session_dir, suite_dir]
    anchors = [code_dir, session_dir]
    suite_prefix = os.path.relpath(suite_dir, session_dir).replace(os.sep, "/") + "/"

    for required in REQUIRED:
        if not os.path.isfile(os.path.join(prompts_dir, required)):
            fail(f"{required} is missing")

    # Batch records and anything else a later session adds are not checked.
    texts = {
        name: read(os.path.join(prompts_dir, name))
        for name in sorted(os.listdir(prompts_dir))
        if re.match(r"^\d\d-[a-z0-9-]+\.md$", name) or name == "flow-catalogue.md"
    }
    shape = check_catalogue(texts["flow-catalogue.md"]) if "flow-catalogue.md" in texts else None

    members = set()
    for name, text in texts.items():
        check_slots(name, text)
        check_phase_references(name, text, prompts_dir)
        check_paths(name, text, bases, anchors, suite_prefix)
        check_urls(name, text)
        check_secrets(name, text)
        if shape:
            check_counts(name, text, *shape)
        members |= collect_members(text)

    check_members(members, code_dir)
    print(f"code references checked: {len(members)}")

    for line in fails:
        print("FAIL  " + line)
    for line in checks:
        print("CHECK " + line)
    print(f"{len(fails)} failed, {len(checks)} to check")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(main())
