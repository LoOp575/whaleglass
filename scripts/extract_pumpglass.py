#!/usr/bin/env python3
"""Extract and display text content from fetched PumpGlass pages."""
import json
import re
import sys


def html_to_text(html: str) -> str:
    """Convert HTML to readable plain text."""
    text = re.sub(r'<script[^>]*>[\s\S]*?</script>', ' ', html)
    text = re.sub(r'<style[^>]*>[\s\S]*?</style>', ' ', text)
    text = re.sub(r'<br\s*/?>', '\n', text)
    text = re.sub(r'</(p|div|h[1-6]|li|tr|section)>', '\n', text)
    text = re.sub(r'<[^>]+>', ' ', text)
    # HTML entities
    replacements = {
        '&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>',
        '&quot;': '"', '&#39;': "'", '&rsquo;': "'", '&ndash;': '-', '&mdash;': '—'
    }
    for k, v in replacements.items():
        text = text.replace(k, v)
    text = re.sub(r'[ \t]+', ' ', text)
    text = re.sub(r'\n\s*\n+', '\n\n', text)
    return text.strip()


def main():
    path = sys.argv[1]
    max_chars = int(sys.argv[2]) if len(sys.argv) > 2 else 6000
    with open(path) as f:
        data = json.load(f)
    d = data.get('data', {})
    print(f"TITLE: {d.get('title', 'N/A')}")
    print(f"URL: {d.get('url', 'N/A')}")
    print("=" * 60)
    text = html_to_text(d.get('html', ''))
    print(text[:max_chars])


if __name__ == '__main__':
    main()
