#!/usr/bin/env python3
"""Prepare a small UTF-8 TSV/JSON dictionary; optionally pack using mdict-utils.

This desktop helper is independent of the plugin. No dictionary is downloaded.
"""

import argparse
import csv
import html
import json
from pathlib import Path
import shutil
import subprocess


def read_entries(source, html_input=False):
    if source.suffix.lower() == ".json":
        data = json.loads(source.read_text(encoding="utf-8-sig"))
        if not isinstance(data, dict):
            raise ValueError("JSON must be an object: {headword: definition}.")
        rows = data.items()
    else:
        with source.open(encoding="utf-8-sig", newline="") as stream:
            rows = list(csv.reader(stream, delimiter="\t"))
        # PyGlossary Tabfile uses literal \\n and \\t inside definitions.
        rows = [row for row in rows if row and not (len(row) == 1 and not row[0].strip())]
    entries = {}
    for number, row in enumerate(rows, 1):
        if len(row) != 2 or not all(isinstance(value, str) for value in row):
            raise ValueError(f"Entry {number}: expected exactly two text fields.")
        word, definition = row
        word = word.strip()
        if not word or word == "</>" or any(char in word for char in "\r\n\t\0"):
            raise ValueError(f"Entry {number}: invalid headword.")
        if source.suffix.lower() != ".json":
            definition = definition.replace(r"\n", "\n").replace(r"\t", "\t")
        if not definition.strip() or "\0" in definition:
            raise ValueError(f"Entry {number}: empty or invalid definition.")
        if html_input:
            if any(line.strip() == "</>" for line in definition.splitlines()):
                raise ValueError(f"Entry {number}: reserved MDict delimiter in HTML.")
            body = definition
        else:
            body = "<p>" + html.escape(definition).replace("\n", "<br>\n") + "</p>"
        # Repeated senses remain together rather than silently overwriting one another.
        entries.setdefault(word, []).append(body)
    if not entries:
        raise ValueError("No dictionary entries found.")
    return entries


def convert(source, output, title, html_input=False, pack=False, mdict="mdict"):
    source, output = Path(source).resolve(), Path(output).resolve()
    if output.exists():
        raise ValueError("Output directory already exists; choose a new directory.")
    if not output.parent.is_dir():
        raise ValueError("Output parent directory must already exist.")
    entries = read_entries(source, html_input)
    executable = shutil.which(mdict) if pack else None
    if pack and not executable:
        raise ValueError("mdict executable not found. Install mdict-utils in the active environment.")
    output.mkdir()
    with (output / "dictionary.txt").open("x", encoding="utf-8", newline="\n") as stream:
        for word, senses in entries.items():
            stream.write(word + "\n" + "\n<hr>\n".join(senses) + "\n</>\n")
    (output / "title.html").write_text(html.escape(title), encoding="utf-8")
    (output / "description.html").write_text(
        "Converted from " + html.escape(source.name) + ".", encoding="utf-8")
    if pack:
        # No shell invocation: filenames and titles are never executed as commands.
        subprocess.run([
            executable, "--title", "title.html", "--description", "description.html",
            "-a", "dictionary.txt", "dictionary.mdx",
        ], cwd=output, check=True)
        if not (output / "dictionary.mdx").is_file():
            raise RuntimeError("mdict exited without creating dictionary.mdx; sources are retained.")
    return len(entries)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="UTF-8 headerless TSV/Tabfile or JSON object")
    parser.add_argument("output", type=Path, help="New output directory; never overwritten")
    parser.add_argument("--title", default="Personal dictionary")
    parser.add_argument("--html", action="store_true", help="Definitions already contain trusted HTML")
    parser.add_argument("--pack", action="store_true", help="Run installed mdict-utils to write MDX2")
    parser.add_argument("--mdict", default="mdict", help="mdict executable name or absolute path")
    args = parser.parse_args()
    try:
        count = convert(args.source, args.output, args.title, args.html, args.pack, args.mdict)
    except (OSError, ValueError, RuntimeError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"Conversion failed: {error}\nAny created output is retained for inspection.\n")
    print(f"Prepared {count} headwords in {args.output}")


if __name__ == "__main__":
    main()
