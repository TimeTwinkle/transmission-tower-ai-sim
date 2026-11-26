
import win32com.client, sys, time
def t(label, fn):
    t0 = time.time()
    try:
        r = fn()
        print(label, "OK:", r, f"({time.time()-t0:.1f}s)")
    except Exception as e:
        print(label, "FAIL:", repr(e), f"({time.time()-t0:.1f}s)")
t("Dispatch AutoCAD.Application", lambda: (lambda a: a.Version + " / " + a.Name)(win32com.client.Dispatch("AutoCAD.Application")))
