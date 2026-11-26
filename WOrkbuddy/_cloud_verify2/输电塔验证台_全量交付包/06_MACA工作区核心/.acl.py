
import win32api, win32security, win32con, ctypes
clsid = r"{E76F49EB-7DAE-4682-ADE6-6C12ECA76DD7}"
for hive, name in [(win32con.HKEY_CLASSES_ROOT, "CLSID"), (win32con.HKEY_LOCAL_MACHINE, "HKLM-CLSID"), (win32con.HKEY_CURRENT_USER, "HKCU-CLSID")]:
    subkey = rf"CLSID\{clsid}"
    try:
        k = win32api.RegOpenKeyEx(hive, subkey, 0, win32con.KEY_READ | win32con.READ_CONTROL)
        try:
            sd = win32security.GetSecurityInfo(k, win32security.OWNER_SECURITY,
                                              win32security.GROUP_SECURITY, win32security.DACL_SECURITY, None, None, None, None, None)
            dacl = sd[3]
            sddl = win32security.ConvertSecurityDescriptorToStringSecurityDescriptor(dacl, win32security.SDDL_REVISION, win32security.DACL_SECURITY_INFO, None)
            print(name, "CLSID SDDL:", sddl)
        except Exception as e:
            print(name, "GetSecurityInfo fail:", e)
        win32api.RegCloseKey(k)
    except Exception as e:
        print(name, "open fail:", e)
# also AppId key (per-user)
try:
    k = win32api.RegOpenKeyEx(win32con.HKEY_CURRENT_USER, rf"SOFTWARE\Classes\AppId\{clsid}", 0, win32con.KEY_READ | win32con.READ_CONTROL)
    sd = win32security.GetSecurityInfo(k, win32security.OWNER_SECURITY, win32security.GROUP_SECURITY, win32security.DACL_SECURITY, None, None, None, None, None)
    print("HKCU AppId SDDL:", win32security.ConvertSecurityDescriptorToStringSecurityDescriptor(sd[3], win32security.SDDL_REVISION, win32security.DACL_SECURITY_INFO, None))
    win32api.RegCloseKey(k)
except Exception as e:
    print("HKCU AppId:", e)
