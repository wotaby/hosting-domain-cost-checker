#!/usr/bin/env python3
"""BL-060 verify: runs pure functions of app.js via node + static checks. Exit 0 on all pass."""
import json, os, re, subprocess, sys
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
passed = failed = 0
def check(name, cond, detail=""):
    global passed, failed
    if cond: passed += 1; print("PASS", name)
    else: failed += 1; print("FAIL", name, detail)
def node(expr):
    js = "const A=require(%s);const out=(%s);console.log(JSON.stringify(out));" % (json.dumps(os.path.join(ROOT, "app.js")), expr)
    r = subprocess.run(["node", "-e", js], capture_output=True, text=True)
    if r.returncode != 0: raise RuntimeError(r.stderr)
    return json.loads(r.stdout)
def route(res, id_): return [r for r in res["routes"] if r["id"] == id_][0]
def aids(inp): return [a["id"] for a in node("A.alerts(%s)" % json.dumps(inp))]
def comp(inp): return node("A.computeRoutes(%s)" % json.dumps(inp))

html = open(os.path.join(ROOT, "index.html"), encoding="utf-8").read()
js = open(os.path.join(ROOT, "app.js"), encoding="utf-8").read()
css = open(os.path.join(ROOT, "style.css"), encoding="utf-8").read()

# T01
b = dict(siteType="static", commercial=False, years=3, domainType="subdomain")
r = comp(b)
check("T01 cheapest is free static", r["cheapest"]["id"] in ("github", "cloudflare") and r["cheapest"]["total"] == 0)
check("T01 budget server 36mo >= 11880 (sakura 18000 listed)", route(r, "budget")["total"] in (11880, 18000))
check("T01 saving vs budget shown", r["savingVsBudget"] == route(r, "budget")["total"])
check("T01 no maintenance alert", "maintenance_fee" not in aids(b))
check("T01 static overinvest alert", "static_overinvest" in aids(b))
# T02
b = dict(siteType="static", commercial=True, years=3, domainType="com")
r = comp(b)
v = route(r, "vercel")
check("T02 vercel pro plan", v["vercelPlan"] == "pro")
check("T02 vercel monthly 3326", v["vercelMonthly"] == 3326, v["vercelMonthly"])
check("T02 vercel 3y server 119736", v["serverTotal"] == 119736, v["serverTotal"])
check("T02 vercel alert", "vercel_commercial" in aids(b))
check("T02 cloudflare cheapest", r["cheapest"]["id"] in ("github", "cloudflare"))
check("T02 domain total included (onamae com 1408+1767*2)", route(r, "cloudflare")["domainTotal"] == 1408 + 1767 * 2, route(r, "cloudflare")["domainTotal"])
# T03
b = dict(siteType="wordpress", commercial=True, years=3, domainType="com")
r = comp(b)
check("T03 github unsupported", not route(r, "github")["supported"] and "WordPress" in route(r, "github")["reason"])
check("T03 cloudflare/vercel unsupported", not route(r, "cloudflare")["supported"] and not route(r, "vercel")["supported"])
check("T03 wp alert", "wp_unsupported" in aids(b))
check("T03 lolipop high 23760 domain free in options", any(o["id"] == "lolihigh" and o["serverTotal"] == 23760 for o in route(r, "wp")["options"]))
sakura = [o for o in route(r, "budget")["options"] if o["id"] == "sakura"][0]
check("T03 sakura 18000 + domain 3y", sakura["total"] == 18000 + 1408 + 1767 * 2, sakura)
check("T03 ranked excludes unsupported", all(x["supported"] for x in r["ranked"]))
# T04
b = dict(siteType="static", years=3, domainType="jp", registrar="onamae")
r = comp(b)
sch = r["domainSchedule"]
check("T04 year1 = 1 yen", sch[0] == 1, sch)
check("T04 year2/3 ~3921", sch[1] == 3921 and sch[2] == 3921, sch)
check("T04 yr2-3 sum ~7843 (+-2)", abs(sch[1] + sch[2] - 7843) <= 2)
dc = node("A.domainCompare(%s,10)" % json.dumps(b))
xs = [x for x in dc["rows"] if x["id"] == "xserver"][0]
check("T04 xserver 3102*3 = 9306", xs["totalN"] == 9306, xs["totalN"])
check("T04 reversal year found", isinstance(dc["reversalYear"], int) and dc["reversalYear"] >= 4, dc["reversalYear"])
check("T04 maintenance alert", "maintenance_fee" in aids(b))
# T05
b = dict(siteType="wordpress", years=1, domainType="com")
a = aids(b)
check("T05 lockin alert", "lockin" in a)
check("T05 short contract alert", "short_contract" in a)
r = comp(b)
check("T05 1y xserver 13200 option", any(o["id"] == "xserver" and o["serverTotal"] == 13200 for o in route(r, "wp")["options"]))
# T06
b = dict(siteType="static", years=3, domainType="subdomain", fx=0, fxFee=0)
r = comp(b)
txt = json.dumps(r)
check("T06 no NaN/null total for free", r["cheapest"]["total"] == 0 and "NaN" not in txt)
check("T06 vercel pro with fx0", comp(dict(b, commercial=True))["routes"][2]["serverTotal"] == 0)
check("T06 checklist renders", len(node("A.checklist(%s)" % json.dumps(b))) > 50)
# edge
r = comp(dict(siteType="bogus", years="x", fx="abc", domainType="zzz"))
check("edge invalid input falls back", r["state"]["years"] == 3 and r["state"]["fx"] == 160.5 and r["state"]["siteType"] == "static")
r = comp(dict(siteType="static", years=3, domainType="jp", registrar="cloudflare"))
check("edge cloudflare .jp unsupported", all(rt["total"] is None for rt in r["routes"] if rt["id"] in ("github", "vercel")))
r = comp(dict(siteType="nextjs_app", years=3, domainType="subdomain"))
check("edge nextjs rental unsupported", not route(r, "budget")["supported"] and not route(r, "wp")["supported"])
r = comp(dict(siteType="wordpress", years=3, domainType="com", overrides={"xserver": 500, "lolihigh": 9999, "conoha": 9999, "sakura": 9999, "lolilite": 9999}))
check("edge override monthly", route(r, "wp")["serverTotal"] == 500 * 36)
r = comp(dict(siteType="static", years=3, domainType="com", registrar="onamae", surchargePct=0))
check("edge surcharge override 0", r["domainSchedule"][1] == 1408)
r = comp(dict(siteType="static", years=2, domainType="com", registrar="cloudflare"))
check("edge cloudflare com yen 1858", r["domainSchedule"][0] == 1858, r["domainSchedule"])
# static checks
check("html has badge", "参考目安（2026年12月時点）" in html)
check("html has disclaimer", "最終申込前" in html)
check("localStorage key", "hosting_domain_cost_checker_v1" in js)
check("no external CDN/script src", not re.search(r'(src|href)\s*=\s*"https?://', html) and "https://" not in css)
check("no ASP links", not re.search(r'a8\.net|px\.a8|a8mat|a8sns|afb|valuecommerce', html + js, re.I))
check("html wiring ids", all(i in html for i in ['id="routes"', 'id="alerts"', 'id="checklistText"', 'id="copyBtn"']))
r = subprocess.run(["node", "--check", os.path.join(ROOT, "app.js")], capture_output=True, text=True)
check("node --check app.js", r.returncode == 0, r.stderr)
print("%d passed, %d failed" % (passed, failed))
sys.exit(0 if failed == 0 else 1)
