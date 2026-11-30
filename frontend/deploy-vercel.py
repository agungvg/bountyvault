#!/usr/bin/env python3
"""Deploy BountyVault's static Next.js export (out/) to Vercel via REST API.

Multi-file version of the custom.vercel helper pattern (same auth, same
upload-then-reference-by-sha flow — never inline base64 file data):
  1. GET /v9/projects/bountyvault (team rugs3); create it if missing.
  2. Upload every file in out/ via POST /v2/files (x-vercel-digest: sha1).
  3. POST /v13/deployments with files=[{file, sha}], framework null (static).
  4. Poll until READY and print the URL.

Auth: stored custom.vercel credential via dynamic_credentials (surrogate
exchange). Never pass a token on the command line or in env.
Usage: python3 deploy-vercel.py [--target production|preview]
"""
import argparse
import hashlib
import json
import os
import sys
import time
import urllib.request

sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
from dynamic_credentials import add_surrogate_to_request, read_json_response

API = "https://api.vercel.com"
TEAM = "rugs3"
PROJECT = "bountyvault"
OUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "out")


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise RuntimeError("redirect refused, verify the endpoint")


def api_call(method, path, body=None, raw=None, extra_headers=None):
    url = API + path
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    req = urllib.request.Request(url, data=data, method=method)
    if body is not None:
        req.add_header("Content-Type", "application/json")
    if extra_headers:
        for k, v in extra_headers.items():
            req.add_header(k, v)
    add_surrogate_to_request(req, "custom.vercel", allowed_hosts=["api.vercel.com"])
    try:
        with urllib.request.build_opener(NoRedirect()).open(req, timeout=180) as resp:
            return resp.status, read_json_response(resp)
    except urllib.error.HTTPError as e:
        try:
            return e.code, read_json_response(e)
        except Exception:
            return e.code, {"error": str(e)}


def collect_files():
    files = []
    for root, _dirs, names in os.walk(OUT_DIR):
        for name in names:
            full = os.path.join(root, name)
            rel = os.path.relpath(full, OUT_DIR).replace(os.sep, "/")
            with open(full, "rb") as f:
                content = f.read()
            files.append((rel, content))
    files.sort()
    return files


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--target", default="production", choices=["production", "preview"])
    args = ap.parse_args()

    status, proj = api_call("GET", f"/v9/projects/{PROJECT}?teamId={TEAM}")
    if status == 200:
        print(f"project exists: name={proj.get('name')} id={proj.get('id')}", file=sys.stderr)
    elif status == 404:
        print("project missing — creating bountyvault (static, no framework)", file=sys.stderr)
        status, proj = api_call(
            "POST", f"/v10/projects?teamId={TEAM}",
            {"name": PROJECT, "framework": None},
        )
        print(f"project create: HTTP {status} -> {proj}", file=sys.stderr)
        if status not in (200, 201):
            return 1
    else:
        print(f"project check failed: HTTP {status} {proj}", file=sys.stderr)
        return 1

    files = collect_files()
    print(f"uploading {len(files)} files from out/", file=sys.stderr)
    refs = []
    for rel, content in files:
        sha1 = hashlib.sha1(content).hexdigest()
        status, uploaded = api_call(
            "POST", f"/v2/files?teamId={TEAM}", raw=content,
            extra_headers={
                "Content-Type": "application/octet-stream",
                "x-vercel-digest": sha1,
            },
        )
        if status != 200:
            print(f"upload failed for {rel}: HTTP {status} {uploaded}", file=sys.stderr)
            return 1
        urls = uploaded.get("urls") if isinstance(uploaded, dict) else None
        file_sha = urls[0].rstrip("/").rsplit("/", 1)[-1] if urls else sha1
        refs.append({"file": rel, "sha": file_sha})
    print(f"uploaded {len(refs)} files", file=sys.stderr)

    body = {
        "name": PROJECT,
        "files": refs,
        "projectSettings": {"framework": None},
        "target": args.target,
    }
    status, dep = api_call("POST", f"/v13/deployments?teamId={TEAM}", body)
    print(f"deploy: HTTP {status}", file=sys.stderr)
    if status not in (200, 201):
        print(json.dumps(dep, indent=2))
        return 1
    dep_id = dep.get("id")
    print(f"DEPLOYMENT_ID={dep_id}")
    print(f"URL={dep.get('url')}")
    for _ in range(40):
        time.sleep(15)
        status, cur = api_call("GET", f"/v13/deployments/{dep_id}?teamId={TEAM}")
        state = cur.get("readyState") if isinstance(cur, dict) else None
        print(f"poll: HTTP {status} readyState={state}", file=sys.stderr)
        if state == "READY":
            print(f"READY_URL={cur.get('url')}")
            return 0
        if state in ("ERROR", "CANCELED"):
            print(json.dumps(cur, indent=2))
            return 1
    print("timed out waiting for READY — check the deployment in Vercel", file=sys.stderr)
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
