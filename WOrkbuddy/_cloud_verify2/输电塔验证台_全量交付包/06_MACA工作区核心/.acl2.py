
import winreg, win32security, win32api
clsid = "{E76F49EB-7DAE-4682-ADE6-6C12ECA76DD7}"
def sddl(hive, subkey, label):
    try:
        k = winreg.OpenKey(hive, subkey, 0, winreg.KEY_READ | winreg.KEY_QUERY_VALUE)
        # raw win32:
        hk = win32api.RegOpenKeyEx(hive, subkey, 0, win32api.KEY_READ)
        sd = win32security.GetSecurityInfo(hk, win32security.SECURITY_DESCRIPTOR_REVISION, win32security.DACL_SECURITY)
        s = win32security.ConvertSecurityDescriptorToStringSecurityDescriptor(sd[1], win32security.SECURITY_DESCRIPTOR_REVISION, win32security.DACL_SECURITY, None)
        print(label, "SDDL:", s)
        win32api.RegCloseKey(hk)
    except Exception as e:
        print(label, "FAIL:", repr(e))
sddl(winreg.HKEY_CLASSES_ROOT, rf"CLSID\{clsid}", "HKCR CLSID")
sddl(winreg.HKEY_CURRENT_USER, rf"SOFTWARE\Classes\CLSID\{clsid}", "HKCU Classes CLSID")
sddl(winreg.HKEY_LOCAL_MACHINE, rf"SOFTWARE\Classes\CLSID\{clsid}", "HKLM Classes CLSID")
# find where the CLSID actually lives
for hive, name in [(winreg.HKEY_CURRENT_USER, "HKCU"), (winreg.HKEY_LOCAL_MACHINE, "HKLM")]:
    try:
        k = winreg.OpenKey(hive, "SOFTWARE\\Classes\\CLSID")
        found = False
        i = 0
        while True:
            try:
                v = winreg.EnumKey(k, i); i += 1
                if v == clsid:
                    found = True; print(name, "Classes CLSID exists:", v)
            except OSError:
                break
        if not found: print(name, "Classes CLSID: NOT FOUND")
    except OSError as e:
        print(name, "Classes CLSID open fail:", e)
