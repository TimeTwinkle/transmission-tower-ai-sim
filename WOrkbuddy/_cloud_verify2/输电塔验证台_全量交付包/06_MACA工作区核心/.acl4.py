
import winreg, win32security, win32api, win32con
names = [n for n in dir(win32security) if "SECURITY" in n or "OWNER" in n or "GROUP" in n or "DACL" in n or "LABEL" in n]
print("candidates:", names)
clsid = "{E76F49EB-7DAE-4682-ADE6-6C12ECA76DD7}"
def sddl(hive, subkey, label):
    try:
        hk = win32api.RegOpenKeyEx(hive, subkey, 0, win32con.KEY_READ | win32con.KEY_QUERY_VALUE)
        rev = getattr(win32security, "SECURITY_DESCRIPTOR_REVISION", 1)
        sd = win32security.GetSecurityInfo(hk, rev, 4)  # 4 == DACL_SECURITY
        s = win32security.ConvertSecurityDescriptorToStringSecurityDescriptor(sd[1], rev, 4, None)
        print(label, "SDDL:", s)
        win32api.RegCloseKey(hk)
    except Exception as e:
        print(label, "FAIL:", repr(e))
sddl(winreg.HKEY_CURRENT_USER, "SOFTWARE\\Classes\\CLSID\\{clsid}".format(clsid=clsid), "HKCU CLSID")
sddl(winreg.HKEY_LOCAL_MACHINE, "SOFTWARE\\Classes\\CLSID\\{clsid}".format(clsid=clsid), "HKLM CLSID")
sddl(winreg.HKEY_CLASSES_ROOT, "CLSID\\{clsid}".format(clsid=clsid), "HKCR CLSID")
