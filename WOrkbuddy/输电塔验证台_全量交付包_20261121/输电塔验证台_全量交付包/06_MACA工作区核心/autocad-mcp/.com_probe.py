
import os, json, subprocess
os.environ["TEMP"] = os.environ["TMP"] = r"D:\AIToolboxConsole\maca\autocad-mcp\.tmp"
os.environ.setdefault("USERPROFILE", r"C:\Users\TimeTwinkle")
os.environ.setdefault("HOME", r"C:\Users\TimeTwinkle")
import win32com.client as w
import pythoncom
pythoncom.CoInitialize()
out = {}
try:
    out["probe_il"] = subprocess.run(["whoami","/groups"],capture_output=True,text=True,timeout=15).stdout.splitlines()[-3:]
except Exception as e:
    out["probe_il"] = ["il-check-fail "+repr(e)]
try:
    app = w.GetActiveObject("AutoCAD.Application")
    out["attach"] = "OK version=%s docs=%s" % (app.Version, app.Documents.Count)
except Exception as e:
    out["attach"] = "FAIL " + repr(e)
try:
    app = w.Dispatch("AutoCAD.Application")
    out["dispatch"] = "OK version=%s" % app.Version
except Exception as e:
    out["dispatch"] = "FAIL " + repr(e)
with open(r"D:\AIToolboxConsole\maca\autocad-mcp\.com_probe_result.json","w") as f:
    json.dump(out, f, indent=1)
