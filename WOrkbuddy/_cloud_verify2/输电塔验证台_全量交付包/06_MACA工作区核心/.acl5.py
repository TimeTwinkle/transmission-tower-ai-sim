
import winreg, win32security, win32api, win32con
clsid = "{E76F49EB-7DAE-4682-ADE6-6C12ECA76DD7}"
def sddl(hive, subkey, label):
    try:
        hk = win32api.RegOpenKeyEx(hive, subkey, 0, win32con.KEY_READ | win32con.KEY_QUERY_VALUE)
        rev = win32security.SECURITY_DESCRIPTOR_REVISION
        sd = win32security.GetSecurityInfo(hk, rev, win32security.DACL_SECURITY_INFORMATION)
        dacl = sd.GetSecurityDescriptorDacl()
        s = win32security.ConvertSecurityDescriptorToStringSecurityDescriptor(dacl, rev, win32security.DACL_SECURITY_INFORMATION, None)
        print(label, "SDDL:", s)
        win32api.RegCloseKey(hk)
    except Exception as e:
        print(label, "FAIL:", repr(e))
sddl(winreg.HKEY_CURRENT_USER, "SOFTWARE\\Classes\\CLSID\\{clsid}".format(clsid=clsid), "HKCU CLSID")
sddl(winreg.HKEY_LOCAL_MACHINE, "SOFTWARE\\Classes\\CLSID\\{clsid}".format(clsid=clsid), "HKLM CLSID")
sddl(winreg.HKEY_CLASSES_ROOT, "CLSID\\{clsid}".format(clsid=clsid), "HKCR CLSID")
# decode SIDs in the result via python for clarity
