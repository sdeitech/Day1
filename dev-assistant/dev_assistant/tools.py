"""Tools that fetch LIVE package data, so answers are based on facts, not memory.

Free public APIs, no keys needed:
  - deps.dev (Google)  release history, licence, deprecation, repo stars,
                       OpenSSF Scorecard. Covers npm, PyPI, Go, Maven, Cargo,
                       NuGet and RubyGems.
  - OSV.dev            known security vulnerabilities
  - npm / pypistats    download counts
  - GitHub API         archived flag and last push (set GITHUB_TOKEN for a
                       higher rate limit; optional)
"""

import asyncio
import os
from datetime import datetime, timezone
from urllib.parse import quote

import httpx

# Friendly names -> (deps.dev system, OSV ecosystem)
ECOSYSTEMS = {
    "npm": ("NPM", "npm"), "node": ("NPM", "npm"), "nodejs": ("NPM", "npm"),
    "javascript": ("NPM", "npm"), "js": ("NPM", "npm"), "typescript": ("NPM", "npm"),
    "pypi": ("PYPI", "PyPI"), "python": ("PYPI", "PyPI"), "pip": ("PYPI", "PyPI"),
    "go": ("GO", "Go"), "golang": ("GO", "Go"),
    "maven": ("MAVEN", "Maven"), "java": ("MAVEN", "Maven"), "kotlin": ("MAVEN", "Maven"),
    "cargo": ("CARGO", "crates.io"), "rust": ("CARGO", "crates.io"), "crates": ("CARGO", "crates.io"),
    "nuget": ("NUGET", "NuGet"), "dotnet": ("NUGET", "NuGet"), ".net": ("NUGET", "NuGet"), "csharp": ("NUGET", "NuGet"),
    "rubygems": ("RUBYGEMS", "RubyGems"), "ruby": ("RUBYGEMS", "RubyGems"), "gem": ("RUBYGEMS", "RubyGems"),
}

TIMEOUT = httpx.Timeout(15.0)
HEADERS = {"User-Agent": "dev-assistant/1.0"}


def _days_since(iso: str | None) -> int | None:
    if not iso:
        return None
    dt = datetime.fromisoformat(iso.replace("Z", "+00:00"))
    return (datetime.now(timezone.utc) - dt).days


async def _get_json(client: httpx.AsyncClient, url: str, **kw):
    try:
        r = await client.get(url, **kw)
        return r.json() if r.status_code == 200 else None
    except (httpx.HTTPError, ValueError):
        return None


async def _vulnerabilities(client, osv_eco: str, name: str, version: str) -> dict:
    try:
        r = await client.post("https://api.osv.dev/v1/query", json={
            "package": {"name": name, "ecosystem": osv_eco}, "version": version})
        vulns = r.json().get("vulns", []) if r.status_code == 200 else []
    except (httpx.HTTPError, ValueError):
        return {"error": "OSV lookup failed"}
    return {
        "count": len(vulns),
        "items": [{"id": v.get("id"), "summary": (v.get("summary") or "")[:160]} for v in vulns[:8]],
    }


async def _downloads(client, system: str, name: str) -> dict | None:
    if system == "NPM":
        d = await _get_json(client, f"https://api.npmjs.org/downloads/point/last-week/{quote(name, safe='@/')}")
        return {"last_week": d.get("downloads")} if d else None
    if system == "PYPI":
        d = await _get_json(client, f"https://pypistats.org/api/packages/{name.lower()}/recent")
        return {"last_week": d["data"].get("last_week")} if d and "data" in d else None
    return None


async def _project(client, project_id: str) -> dict | None:
    d = await _get_json(client, f"https://api.deps.dev/v3/projects/{quote(project_id, safe='')}")
    if not d:
        return None
    return {
        "repo": project_id,
        "stars": d.get("starsCount"),
        "forks": d.get("forksCount"),
        "open_issues": d.get("openIssuesCount"),
        "openssf_scorecard": (d.get("scorecard") or {}).get("overallScore"),
    }


async def _github(client, repo: str) -> dict | None:
    headers = dict(HEADERS)
    if os.getenv("GITHUB_TOKEN"):
        headers["Authorization"] = f"Bearer {os.environ['GITHUB_TOKEN']}"
    d = await _get_json(client, f"https://api.github.com/repos/{repo}", headers=headers)
    if not d or "full_name" not in d:
        return None
    return {
        "repo": d["full_name"],
        "url": d.get("html_url"),
        "description": d.get("description"),
        "stars": d.get("stargazers_count"),
        "open_issues": d.get("open_issues_count"),
        "archived": d.get("archived"),
        "last_push": d.get("pushed_at"),
        "days_since_last_push": _days_since(d.get("pushed_at")),
        "license": (d.get("license") or {}).get("spdx_id"),
        "default_branch": d.get("default_branch"),
    }


async def _research(client: httpx.AsyncClient, name: str, ecosystem: str) -> dict:
    eco = ECOSYSTEMS.get(ecosystem.strip().lower())
    if not eco:
        return {"error": f"Unknown ecosystem '{ecosystem}'. Use one of: npm, pypi, go, maven, cargo, nuget, rubygems."}
    system, osv_eco = eco
    name = name.strip()
    if system == "PYPI":
        name = name.lower()

    pkg = await _get_json(client, f"https://api.deps.dev/v3/systems/{system}/packages/{quote(name, safe='')}")
    if not pkg or not pkg.get("versions"):
        return {"package": name, "ecosystem": osv_eco,
                "error": "Package NOT FOUND in this ecosystem. It may not exist - do not recommend it."}

    versions = [v for v in pkg["versions"] if v.get("publishedAt")]
    versions.sort(key=lambda v: v["publishedAt"])
    default = next((v for v in pkg["versions"] if v.get("isDefault")), versions[-1] if versions else pkg["versions"][-1])
    latest_version = default["versionKey"]["version"]
    newest = versions[-1] if versions else default
    releases_12m = sum(1 for v in versions if (_days_since(v["publishedAt"]) or 9999) <= 365)

    ver = await _get_json(
        client,
        f"https://api.deps.dev/v3/systems/{system}/packages/{quote(name, safe='')}/versions/{quote(latest_version, safe='')}",
    ) or {}
    project_id = next((p["projectKey"]["id"] for p in ver.get("relatedProjects", [])
                       if p.get("relationType") == "SOURCE_REPO"), None)

    gh_repo = project_id.removeprefix("github.com/") if project_id and project_id.startswith("github.com/") else None
    vulns, downloads, project, github = await asyncio.gather(
        _vulnerabilities(client, osv_eco, name, latest_version),
        _downloads(client, system, name),
        _project(client, project_id) if project_id else asyncio.sleep(0, None),
        _github(client, gh_repo) if gh_repo else asyncio.sleep(0, None),
    )

    last_release = newest.get("publishedAt")
    days = _days_since(last_release)
    warnings = []
    if ver.get("isDeprecated") or default.get("isDeprecated"):
        warnings.append("Latest version is DEPRECATED: " + (ver.get("deprecatedReason") or default.get("deprecatedReason") or "no reason given"))
    if github and github.get("archived"):
        warnings.append("Source repository is ARCHIVED (no longer maintained)")
    if days is not None and days > 730:
        warnings.append(f"No release for {days // 365} years")
    elif days is not None and days > 365:
        warnings.append("No release in over a year")
    if isinstance(vulns, dict) and vulns.get("count"):
        warnings.append(f"{vulns['count']} known vulnerabilit{'y' if vulns['count'] == 1 else 'ies'} in latest version {latest_version}")
    if project and project.get("openssf_scorecard") is not None and project["openssf_scorecard"] < 4:
        warnings.append(f"Low OpenSSF security scorecard ({project['openssf_scorecard']}/10)")
    if not project_id:
        warnings.append("No linked source repository found")

    return {
        "package": name,
        "ecosystem": osv_eco,
        "latest_version": latest_version,
        "last_release_date": last_release,
        "days_since_last_release": days,
        "releases_in_last_12_months": releases_12m,
        "total_versions": len(pkg["versions"]),
        "first_release_date": versions[0]["publishedAt"] if versions else None,
        "license": ", ".join(ver.get("licenses") or []) or None,
        "deprecated": bool(ver.get("isDeprecated") or default.get("isDeprecated")),
        "weekly_downloads": (downloads or {}).get("last_week"),
        "vulnerabilities_in_latest": vulns,
        "repository": project,
        "github": github,
        "warnings": warnings,
        "data_sources": "deps.dev, OSV.dev, GitHub API, npm/pypistats download stats",
        "checked_at": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
    }


async def research_package(name: str, ecosystem: str = "npm") -> dict:
    """Get LIVE health data for one open-source package.

    Use this whenever the user asks if a package is safe / maintained / worth
    using, when it was last updated, its licence, popularity or security.

    Args:
        name: Exact package name, e.g. "express", "requests",
            "github.com/gin-gonic/gin" (Go), "org.slf4j:slf4j-api" (Maven).
        ecosystem: One of npm, pypi, go, maven, cargo, nuget, rubygems
            (aliases like "python", "node", "rust", "java" also work).

    Returns:
        latest version, last release date, days since last release, releases in
        the last 12 months, licence, deprecation, weekly downloads, known
        vulnerabilities, GitHub stars/issues/archived/last push, OpenSSF
        scorecard, and a list of warnings.
    """
    async with httpx.AsyncClient(timeout=TIMEOUT, headers=HEADERS, follow_redirects=True) as client:
        return await _research(client, name, ecosystem)


async def compare_packages(names: list[str], ecosystem: str = "npm") -> dict:
    """Get LIVE health data for 2-5 packages side by side, in one call.

    Use this to compare alternatives (e.g. "axios vs got vs ky") or to check
    whether suggested replacements are actually better.

    Args:
        names: 2 to 5 package names in the same ecosystem.
        ecosystem: One of npm, pypi, go, maven, cargo, nuget, rubygems.

    Returns:
        A dict with a "packages" list, one research_package result per name.
    """
    names = [n for n in names if n.strip()][:5]
    async with httpx.AsyncClient(timeout=TIMEOUT, headers=HEADERS, follow_redirects=True) as client:
        results = await asyncio.gather(*(_research(client, n, ecosystem) for n in names))
    return {"packages": list(results)}


def _eol_status(value, today):
    """endoflife.date fields are either a date string or a boolean."""
    if isinstance(value, bool):
        return value
    return value <= today if value else False


async def check_end_of_life(product: str) -> dict:
    """Get LIVE version + support/end-of-life data for a runtime, language,
    framework, database, OS or tool (from endoflife.date).

    Use this for "what is the latest/LTS version of X?", "is X version N still
    supported?", "when does X reach end of life?", "which version should I use?".
    Works for ~490 products, e.g. nodejs, python, java (use "oracle-jdk" or
    "eclipse-temurin"), go, php, ruby, dotnet, django, angular, react, vue,
    postgresql, mysql, mongodb, redis, ubuntu, debian, kubernetes, docker-engine,
    nginx, terraform.

    Args:
        product: endoflife.date product id, lowercase with dashes (e.g. "nodejs").

    Returns:
        Release cycles (newest first) with latest version, release date, LTS flag,
        whether it is still supported, end-of-life date and days left.
    """
    slug = product.strip().lower().replace(" ", "-").replace(".", "")
    slug = {"node": "nodejs", "node-js": "nodejs", "postgres": "postgresql", "k8s": "kubernetes",
            "golang": "go", "net": "dotnet", "mongo": "mongodb", "docker": "docker-engine"}.get(slug, slug)
    async with httpx.AsyncClient(timeout=TIMEOUT, headers=HEADERS, follow_redirects=True) as client:
        cycles = await _get_json(client, f"https://endoflife.date/api/{slug}.json")
        if not isinstance(cycles, list):
            import difflib
            all_products = await _get_json(client, "https://endoflife.date/api/all.json") or []
            return {"error": f"Product '{product}' not found on endoflife.date.",
                    "did_you_mean": difflib.get_close_matches(slug, all_products, n=5, cutoff=0.5)}

    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    out = []
    for c in cycles[:8]:
        eol = c.get("eol")
        is_eol = _eol_status(eol, today)
        out.append({
            "cycle": c.get("cycle"),
            "latest_version": c.get("latest"),
            "latest_release_date": c.get("latestReleaseDate"),
            "cycle_release_date": c.get("releaseDate"),
            "lts": bool(c.get("lts")) and _eol_status(c.get("lts"), today),
            "still_supported": not is_eol,
            "end_of_life": eol,
            "days_until_eol": -_days_since(eol + "T00:00:00Z") if isinstance(eol, str) else None,
        })
    current_lts = next((c for c in out if c["lts"] and c["still_supported"]), None)
    return {
        "product": slug,
        "today": today,
        "recommended_lts_cycle": current_lts["cycle"] if current_lts else None,
        "cycles": out,
        "source": f"https://endoflife.date/{slug}",
    }


async def check_github_repo(repo: str) -> dict:
    """Get LIVE health data for a GitHub repository (not a package).

    Args:
        repo: "owner/name" or a full https://github.com/owner/name URL.

    Returns:
        stars, open issues, archived flag, last push date and days since,
        licence and description.
    """
    repo = repo.strip().removeprefix("https://").removeprefix("http://").removeprefix("github.com/")
    repo = "/".join(repo.split("/")[:2]).removesuffix(".git")
    async with httpx.AsyncClient(timeout=TIMEOUT, headers=HEADERS, follow_redirects=True) as client:
        result = await _github(client, repo)
    return result or {"error": f"Repository '{repo}' not found, or GitHub rate limit reached."}
