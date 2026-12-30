#!/usr/bin/env python3
"""Compact exact-coordinate runtime license declarations and current OSV query; unresolved is explicit."""
import argparse,datetime,hashlib,json,os,pathlib,subprocess,xml.etree.ElementTree as ET,zipfile

def main():
    p=argparse.ArgumentParser();p.add_argument("--gradle-home",type=pathlib.Path,default=pathlib.Path(os.getenv("GRADLE_USER_HOME",str(pathlib.Path.home()/".gradle"))))
    p.add_argument("--output",type=pathlib.Path,required=True);p.add_argument("--osv",action="store_true");p.add_argument("--fetch-missing-poms",action="store_true");a=p.parse_args()
    root=pathlib.Path(__file__).resolve().parents[1]
    platform={}
    coords={}
    for inventory in sorted((root/"gradle/runtime-inventory").glob("*.json")):
        raw=inventory.read_bytes(); data=json.loads(raw)
        label=inventory.stem; platform[label]={"sha256":hashlib.sha256(raw).hexdigest(),"components":len(data["components"]),"artifacts":len(data["artifacts"])}
        for c in data["components"]:
            key=(c["group"],c["name"],c["version"])
            coords.setdefault(key,set()).add(label)
    cache=a.gradle_home/"caches/modules-2/files-2.1"
    pom_cache={}
    def pom_metadata(key):
        if key in pom_cache:return pom_cache[key]
        group,name,version=key
        base=cache/group/name/version
        poms=list(base.glob("*/*.pom"))
        url=None
        if poms:
            raws={f.read_bytes() for f in poms}
            if len(raws)!=1:raise ValueError("Conflicting cached Maven metadata: "+":".join(key))
            raw=raws.pop()
        elif a.fetch_missing_poms:
            # Fetch only exact public Maven coordinates, not arbitrary POM-provided URLs.
            if any(not k or any(c not in "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.+-" for c in k) for k in key):
                raise ValueError("Unsafe Maven coordinate")
            url=f"https://repo.maven.apache.org/maven2/{group.replace('.','/')}/{name}/{version}/{name}-{version}.pom"
            response=subprocess.run(["curl","--fail","--silent","--show-error","--max-time","25",url],
                                    capture_output=True,check=True,timeout=30)
            raw=response.stdout
        else:
            pom_cache[key]=None
            return None
        if len(raw)>2*1024*1024:raise ValueError("Oversized Maven metadata")
        doc=ET.fromstring(raw)
        ns={"m":"http://maven.apache.org/POM/4.0.0"} if doc.tag.startswith("{") else {}
        prefix="m:" if ns else ""
        licenses=[]
        for license in doc.findall(f"{prefix}licenses/{prefix}license",ns):
            licenses.append({"name":license.findtext(prefix+"name",default="",namespaces=ns),"url":license.findtext(prefix+"url",default="",namespaces=ns)})
        par=doc.find(prefix+"parent",ns)
        parent=tuple(par.findtext(prefix+k,default="",namespaces=ns) for k in ("groupId","artifactId","version")) if par is not None else None
        metadata={"coordinate":":".join(key),"pomSha256":hashlib.sha256(raw).hexdigest(),"source":url or "local Gradle POM cache",
                  "licenses":licenses,"parent":parent}
        pom_cache[key]=metadata
        return metadata
    def inherited_licenses(key):
        visited=set()
        cursor=key
        while cursor is not None and cursor not in visited and len(visited)<8:
            visited.add(cursor)
            metadata=pom_metadata(cursor)
            if metadata is None:break
            if metadata["licenses"]:
                return metadata["licenses"],{"coordinate":metadata["coordinate"],"pomSha256":metadata["pomSha256"],"source":metadata["source"]}
            cursor=metadata["parent"]
        return [],None
    rows=[]
    for group,name,version in sorted(coords):
        key=(group,name,version);base=cache/group/name/version
        metadata=pom_metadata(key)
        licenses,license_source=inherited_licenses(key)
        parent=":".join(metadata["parent"]) if metadata is not None and metadata["parent"] is not None else None
        embedded=set()
        for jar in base.glob("*/*.jar"):
            with zipfile.ZipFile(jar) as archive:
                for filename in archive.namelist():
                    upper=filename.upper()
                    if upper.startswith("META-INF/") and any(term in upper.rsplit("/",1)[-1] for term in ("LICENSE","NOTICE","COPYING")):
                        embedded.add(filename)
        status="declared" if licenses and all(x["name"] for x in licenses) else "review-required"
        rows.append({"coordinate":":".join(key),"platforms":sorted(coords[key]),"declaredLicenses":licenses,
                     "parentPom":parent,"licenseSource":license_source,"embeddedNoticeFiles":sorted(embedded),"status":status})
    report={"schema":1,"scope":"exact audited runtime Maven coordinates; excludes JDK, system and build-only dependencies",
            "platforms":platform,"coordinates":len(rows),"licenseDeclared":sum(r["status"]=="declared" for r in rows),
            "licenseReviewRequired":sum(r["status"]!="declared" for r in rows),"entries":rows,
            "licenseCaveat":"Maven POM declarations (including exact parent POM inheritance) and local embedded filenames are inventory, not a legal conclusion; platform-native embedded notices and redistribution obligations require review."}
    if a.osv:
        query={"queries":[{"package":{"ecosystem":"Maven","name":group+":"+name},"version":version}
                          for group,name,version in sorted(coords)]}
        # Public coordinates only; no source, user content or credentials.
        response=subprocess.run(["curl","--fail","--silent","--show-error","--max-time","90",
            "-H","Content-Type: application/json","--data-binary","@-","https://api.osv.dev/v1/querybatch"],
            input=json.dumps(query).encode(),capture_output=True,check=True,timeout=100)
        result=json.loads(response.stdout)["results"]
        if len(result)!=len(rows):raise ValueError("Incomplete OSV batch response")
        hits=[]
        for entry,found in zip(rows,result):
            if found.get("vulns"):
                hits.append({"coordinate":entry["coordinate"],"vulnerabilities":[v["id"] for v in found["vulns"]]})
        report["osv"]={"checkedAt":datetime.datetime.now(datetime.timezone.utc).isoformat(),
                       "endpoint":"https://api.osv.dev/v1/querybatch","queried":len(rows),"matches":hits,
                       "responseSha256":hashlib.sha256(response.stdout).hexdigest(),
                       "caveat":"Known indexed advisories only; no result is not a guarantee of security."}
    a.output.parent.mkdir(parents=True,exist_ok=True)
    a.output.write_text(json.dumps(report,indent=2)+"\n",encoding="utf-8")
    print(json.dumps({k:v for k,v in report.items() if k!="entries"},separators=(",",":")))

if __name__=="__main__":main()
