
import win32com.client, time
def t(label, fn, to=45):
    t0 = time.time()
    try:
        r = fn()
        print(label, "OK:", r, f"({time.time()-t0:.1f}s)")
        return r
    except Exception as e:
        print(label, "FAIL:", repr(e), f"({time.time()-t0:.1f}s)")
        return None
a = t("GetActiveObject", lambda: win32com.client.GetActiveObject("AutoCAD.Application"))
if not a:
    a = t("Dispatch", lambda: win32com.client.Dispatch("AutoCAD.Application"))
if a:
    try:
        print("App:", a.Name, a.Version)
        docs = a.Documents
        print("open docs:", docs.Count)
        for i in range(1, docs.Count + 1):
            d = docs.Item(i)
            print(f"  [{i}] {d.Name} | units={d.GetUnits} layers={d.Layers.Count} entities={d.ModelSpace.Count if hasattr(d.ModelSpace,'Count') else '?'}" if False else f"  [{i}] {d.Name}")
        d = docs.Item(1)
        ms = d.ModelSpace
        try: print("ModelSpace count:", ms.Count)
        except Exception as e: print("ModelSpace.Count fail:", e)
    except Exception as e:
        print("inspect fail:", repr(e))
