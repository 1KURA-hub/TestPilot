"""Run the reviewed DevFlow checkout outside AITP, using isolated test services."""
import argparse
import json
import os
import secrets
import subprocess
import tempfile
import time
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path

import httpx
from aitp_ci.allure import collect
from aitp_ci.inspection import scan
from aitp_ci.indexer import Index
from aitp_ci.sync import collected
from aitp_protocol.inspection import ReportLocation

REPO = "1KURA-hub/devflow-test"
WORKFLOW = ".github/workflows/quality.yml"
JOBS = [
    dict(root="tests/api", job="api", format="allure"),
    dict(root="tests/e2e", job="ui", format="playwright-json"),
]
COMPOSE = ["docker","compose","-f",str(Path(__file__).with_name("compose.yml").resolve())]
ENV = {k: os.environ[k] for k in ("PATH","HOME","TMPDIR","LANG") if k in os.environ}
ENV.update(
    APP_ENV="test", AUTO_MIGRATE="true", HTTP_ADDR="127.0.0.1:28080",
    MYSQL_DSN="devflow:devflow@tcp(127.0.0.1:23307)/devflow?charset=utf8mb4&parseTime=True&loc=Local",
    REDIS_ADDR="127.0.0.1:26379", JWT_SECRET=secrets.token_hex(24),
    DEVFLOW_API_URL="http://127.0.0.1:28080", DEVFLOW_BASE_URL="http://127.0.0.1:28080",
    DEVFLOW_WEB_URL="http://127.0.0.1:25173", CI="true",
)


def verify(folder):
    def git(*args):
        return subprocess.check_output(["git",*args], cwd=folder, text=True).strip()
    if git("status","--porcelain") or git("branch","--show-current") != "main":
        raise RuntimeError("Expected a clean reviewed main checkout")
    if git("remote","get-url","origin") not in (f"https://github.com/{REPO}.git",f"git@github.com:{REPO}.git"):
        raise RuntimeError("Wrong repository")
    return git("rev-parse","HEAD")


def manifests(folder, python, tmp):
    desc=scan(folder, [job["root"] for job in JOBS])
    manifests=[]
    for root in desc.roots:
        path=tmp / root.framework
        if root.framework=="pytest":
            cmd=[python,"-m","pytest","--collect-only","-q","-o","addopts="]
        else:
            cmd=["node_modules/.bin/playwright","test","--list","--reporter=json"]
            root.reports.append(ReportLocation(format="playwright-json",path="tests/e2e/test-results/aitp.json"))
            root.issues=[issue for issue in root.issues if issue!="missing_report"]
        path.write_bytes(subprocess.check_output(cmd,cwd=folder/root.root,env=ENV,timeout=90))
        index=Index(folder,root)
        items=index.build()
        collected(root,items,path)
        print(root.root, sum(i.kind=="test" for i in items), "definitions",sum(len(i.instances) for i in items),"instances")
        manifests.append((root,items,sorted(index.issues)))
    if {r.root for r in desc.roots}!={j["root"] for j in JOBS}:
        raise RuntimeError("Unexpected test roots")
    return desc,manifests


class Bridge:
    def __init__(self, path):
        self.state=path
        self.client=httpx.Client(base_url="http://127.0.0.1/api/v1/",trust_env=False,timeout=90)
        self.config=json.loads(path.read_text()) if path.exists() else {}

    def call(self,method,url,body=None,scope=None,**kwargs):
        headers=kwargs.pop("headers",{})
        if scope:
            headers["Authorization"]="Bearer "+self.config[scope]
        response=self.client.request(method,url,json=body,headers=headers,**kwargs)
        if response.is_error:
            print(method,url,response.status_code,response.text[:350])
        response.raise_for_status()
        return response.json()

    def save(self):
        self.state.touch(mode=0o600,exist_ok=True)
        self.state.write_text(json.dumps(self.config))

    def sync(self,login,sha,description,manifests):
        c=self.config
        self.call("POST","auth/login",json.loads(login.read_text()))
        if not c:
            project=self.call("POST","projects",{"name":"DevFlow Test"})
            c["pid"]=project["project_id"]
            self.save()
        root=f"projects/{c['pid']}"
        self.call("POST",root+"/select",{})
        if "rid" not in c:
            c["rid"]=self.call("POST",root+"/repositories",dict(full_name=REPO,github_id="1462445787",default_branch="main",workflow=WORKFLOW))["id"]
            self.save()
        for scope in ["sync","report"]:
            if scope not in c:
                binding={"repository_id":c["rid"]} if scope=="sync" else {}
                c[scope]=self.call("POST",root+"/tokens",dict(name="DevFlow "+scope,scopes=["ci:"+scope],expires_in_days=30,**binding))["token"]
                self.save()
        url=f"repositories/{c['rid']}"
        source=dict(github_id="1462445787",branch="main",workflow=WORKFLOW,commit_sha=sha,attempt=1,run_number=c.get("number",0)+1)
        self.call("POST","ci/"+url+"/inspect",dict(source,event="local",description=description.model_dump()),"sync")
        self.call("PUT",url+"/build-config",dict(jobs=JOBS))
        for config,items,issues in manifests:
            for i in range(0,len(items),20):
                data=dict(source,version=1,framework=config.framework,root=config.root,issues=issues,part=i//20,total=(len(items)+19)//20,items=[x.model_dump() for x in items[i:i+20]])
                result=self.call("POST","ci/"+url+"/snapshots",data,"sync")
            if result["status"]!="published":
                raise RuntimeError(result)
        c.update(number=source["run_number"],source=source)
        self.save()
        print("Published",c["pid"],c["rid"],sha)

    def enqueue(self):
        for job in JOBS:
            task=self.call("POST",f"repositories/{self.config['rid']}/regressions",dict(root=job["root"],commit_sha=self.config["source"]["commit_sha"]))
            print("Requested",task["id"],job["root"])

    def run(self,folder,python,tmp):
        c=self.config
        sha=verify(folder)
        if sha!=c["source"]["commit_sha"]:
            raise RuntimeError("Sync this checkout before starting")
        endpoint=f"ci/repositories/{c['rid']}/regressions"
        pending=self.call("GET",endpoint+"/pending",scope="sync",params={"commit_sha":sha})
        if not pending:
            return
        run_id=time.time_ns()//1000
        runner=dict(c["source"],run_id=run_id,event="local")
        grants={}
        for tid in pending:
            path=f"{endpoint}/{tid}"
            grants[path]=self.call("POST",path+"/claim",runner,"sync")["lease"]
        meta=dict(repo=REPO,branch="main",commit_sha=sha,external_run_id=f"local-{run_id}",attempt=1)
        gid=self.call("POST","ci/build-groups",dict(meta,repository_id=c["rid"]),"report")["id"]
        print("Running full DevFlow quality checks",pending,gid)
        failed=True
        try:
            for job,code,report in execute(folder,python,tmp):
                fields=dict(meta,group_id=gid,job=job["job"],format=job["format"],exit_code=code)
                build=self.call("POST","ci/builds",scope="report",headers={"Idempotency-Key":f"devflow-{gid}-{job['job']}"},data={"meta":json.dumps(fields)},files={"report":("report.json",report,"application/json")})
                print(job["job"],"exit",code,"run",build["run_id"])
            failed=False
        finally:
            group=self.call("POST",f"ci/build-groups/{gid}/finalize",dict(runner_failed=failed),"report")
            print("Group",gid,group["status"],group["summary"])
            for path,lease in grants.items():
                result=self.call("POST",path+"/report",dict(runner,lease=lease,group_id=gid),"sync")
                print(path,result["status"])
        return group["status"]


@contextmanager
def server(folder,tmp):
    binary=tmp/"server"
    subprocess.run(["go","build","-o",binary,"./cmd/server"],cwd=folder,env=ENV,check=True,timeout=180)
    with (tmp/"server.log").open("w") as log, subprocess.Popen([binary],cwd=folder,env=ENV,stdout=log,stderr=log) as proc:
        try:
            for _ in range(60):
                if proc.poll() is not None:
                    raise RuntimeError("DevFlow startup failed")
                try:
                    if httpx.get(ENV["DEVFLOW_API_URL"]+"/healthz",trust_env=False,timeout=1).is_success:
                        break
                except httpx.TransportError:
                    pass
                time.sleep(.5)
            else:
                raise RuntimeError("DevFlow unavailable")
            yield
        finally:
            proc.terminate()


def execute(folder,python,tmp):
    api=folder/"tests/api"
    results=tmp/"allure"
    run=secrets.token_hex(8)
    env=dict(ENV,CHAOSLAB_PHASE="baseline",CHAOSLAB_RUN_ID=run)
    with server(folder,tmp):
        # Seed real posts and retained likes; exercise Redis loss on this isolated stack only.
        probe=[python,"-m","pytest","-o","addopts=","tests/test_probe.py::test_probe_like_notification"]
        subprocess.run(probe,cwd=api,env=env,check=True,timeout=60)
        subprocess.run([*COMPOSE,"stop","redis"],check=True)
        try:
            env.update(CHAOSLAB_PHASE="fault",CHAOSLAB_FAULT_START=datetime.now(UTC).isoformat())
            subprocess.run(probe,cwd=api,env=env,check=True,timeout=60)
        finally:
            subprocess.run([*COMPOSE,"up","-d","--wait","redis"],check=True)
        env.update(CHAOSLAB_PHASE="recovery",CHAOSLAB_FAULT_END=datetime.now(UTC).isoformat())
        start=time.time_ns()//1000000
        proc=subprocess.run([python,"-m","pytest","-o","addopts=--tb=short","--alluredir",results],cwd=api,env=env,timeout=500)
        report,_=collect(results,start)
        yield JOBS[0],proc.returncode,report.model_dump_json().encode()
    path=tmp/"playwright.json"
    proc=subprocess.run(["node_modules/.bin/playwright","test","--reporter=json"],cwd=folder/"tests/e2e",env=dict(ENV,PLAYWRIGHT_JSON_OUTPUT_FILE=str(path)),timeout=600)
    yield JOBS[1],proc.returncode,path.read_bytes()


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("checkout",type=Path)
    parser.add_argument("python",type=Path)
    parser.add_argument("state",type=Path)
    parser.add_argument("--setup",type=Path)
    parser.add_argument("--enqueue",action="store_true")
    parser.add_argument("--watch",action="store_true")
    args=parser.parse_args()
    folder=args.checkout.resolve()
    bridge=Bridge(args.state)
    with tempfile.TemporaryDirectory() as base:
        if args.setup:
            sha=verify(folder)
            bridge.sync(args.setup,sha,*manifests(folder,args.python,Path(base)))
            if args.enqueue:
                bridge.enqueue()
    while True:
        with tempfile.TemporaryDirectory() as base:
            status=bridge.run(folder,args.python,Path(base))
        if not args.watch:
            return int(status=="failed")
        time.sleep(10)


if __name__=="__main__":
    raise SystemExit(main())
