
import winreg, win32security, win32api, win32con
clsid = "{E76F49EB-7DAE-4682-ADE6-6C12ECA76DD7}"
def sddl(hive, subkey, label):
    try:
        hk = win32api.RegOpenKeyEx(hive, subkey, 0, win32con.KEY_READ | win32con.KEY_QUERY_VALUE)
        sd = win32security.GetSecurityInfo(hk, 1, win32security.DACL_SECURITY_INFORMATION)
        dacl = win32security.GetSecurityDescriptorDacl(sd)
        s = win32security.ConvertSecurityDescriptorToStringSecurityDescriptor(dacl, 1, win32security.SECURITY_DESCRIPTOR_SDF)
        print(label, "SDDL:", s)
        # decode ACEs
        for ace in dacl:
            print("  ACE:", dacl, [ace, ] and win32security.LookupAccountSid(ace[0], 0) if False else "")
        win32api.RegCloseKey(hk)
    except Exception as e:
        print(label, "FAIL:", repr(e))
sddl(winreg.HKEY_CURRENT_USER, "SOFTWARE\\Classes\\CLSID\\{clsid}".format(clsid=clsid), "HKCU CLSID")
sddl(winreg.HKEY_LOCAL_MACHINE, "SOFTWARE\\Classes\\CLSID\\{clsid}".format(clsid=clsid), "HKLM CLSID")
sddl(win32security.HKEY_CLASSES_ROOT if hasattr(win32security, "HKEY_CLASSES_ROOT") else winreg.HKEY_CLASSES_ROOT, "CLSID\\{clsid}".format(clsid=clsid), "HKCR CLSID")
