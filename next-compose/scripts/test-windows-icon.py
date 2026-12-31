import pathlib,struct,tempfile,unittest
from verify_windows_icon import canonical_icon,verify_pe_icon
ROOT=pathlib.Path(__file__).resolve().parents[1]

def synthetic_pe():
    ico,entry,pixels=canonical_icon(ROOT)
    # One numeric resource tree per RT_ICON and RT_GROUP_ICON, each with language 1033.
    resource=bytearray(512+len(pixels))
    def directory(off,items):
        struct.pack_into("<IIHHHH",resource,off,0,0,0,0,0,len(items))
        for i,(key,target) in enumerate(items):struct.pack_into("<II",resource,off+16+i*8,key,target)
    directory(0,[(3,0x80000040),(14,0x80000060)])
    directory(64,[(1,0x80000080)]);directory(96,[(101,0x800000a0)])
    directory(128,[(1033,192)]);directory(160,[(1033,208)])
    struct.pack_into("<IIII",resource,192,0x1000+512,len(pixels),0,0)
    struct.pack_into("<IIII",resource,208,0x1000+256,20,0,0)
    resource[256:276]=ico[:6]+entry+struct.pack("<H",1)
    resource[512:]=pixels
    header=bytearray(512);header[:2]=b"MZ";struct.pack_into("<I",header,0x3c,128)
    header[128:132]=b"PE\0\0";struct.pack_into("<HH",header,132,0x8664,1)
    struct.pack_into("<H",header,148,240);struct.pack_into("<H",header,152,0x20b)
    struct.pack_into("<II",header,152+128,0x1000,len(resource))
    struct.pack_into("<IIII",header,152+240+8,len(resource),0x1000,len(resource),512)
    return bytes(header+resource)

class IconTest(unittest.TestCase):
    def test_exact_and_tampered_pe(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=pathlib.Path(tmp)/"fixture.exe";raw=synthetic_pe();p.write_bytes(raw)
            self.assertEqual(101,verify_pe_icon(p,ROOT)["groupId"])
            damaged=bytearray(raw);damaged[-1]^=1;p.write_bytes(damaged)
            with self.assertRaises(ValueError):verify_pe_icon(p,ROOT)
            damaged=bytearray(raw);damaged[512+256+18]=2;p.write_bytes(damaged)
            with self.assertRaises(ValueError):verify_pe_icon(p,ROOT)
            p.write_bytes(raw[:100])
            with self.assertRaises((ValueError,struct.error)):verify_pe_icon(p,ROOT)

if __name__=="__main__":unittest.main()
