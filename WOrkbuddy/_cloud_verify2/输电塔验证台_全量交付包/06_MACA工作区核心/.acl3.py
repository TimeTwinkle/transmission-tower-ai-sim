
import winreg, win32security, win32api, win32con
clsid = "{E76F49EB-7DAE-4682-ADE6-6C12ECA76DD7}"
def sddl(hive, subkey, label):
    try:
        hk = win32api.RegOpenKeyEx(hive, subkey, 0, win32con.KEY_READ | win32con.KEY_QUERY_VALUE)
        sd = win32security.GetSecurityInfo(hk, win32con.SECURITY_DESCRIPTOR_REVISION, win32con.DACL_SECURITY)
        s = win32security.ConvertSecurityDescriptorToStringSecurityDescriptor(sd[1], win32con.SECURITY_DESCRIPTOR_REVISION, win32con.DACL_SECURITY, None)
        print(label, "SDDL:", s)
        win32api.RegCloseKey(hk)
    except Exception as e:
        print(label, "FAIL:", repr(e))
sddl(winreg.HKEY_CURRENT_USER, rf"SOFTWARE\Classes\CLSID\{clsid}", "HKCU CLSID")
sddl(winreg.HKEY_LOCAL_MACHINE, rf"SOFTWARE\Classes\CLSID\{clsid}", "HKLM CLSID")
sddl(winreg.HKEY_CLASSES_ROOT, rf"CLSID\{clsid}", "HKCR CLSID")
sddl(winreg.HKEY_CLASSES_ROOT, f"AppId\{clsid}", "HKCR AppId")
sddl(winreg.HKEY_CURRENT_USER, rf"SOFTWARE\Classes\AppId\{clsid}", "HKCU AppId")
