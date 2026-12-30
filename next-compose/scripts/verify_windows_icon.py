"""Read PE resources without loading/executing the launcher; verify canonical MooTool ICO."""
import hashlib
import struct
from pathlib import Path

ICON_SHA256="7b7dad6fa0b9763bd34b22337384e049a82281a166efdd4c38be1316283820e4"

def require(condition,message):
    if not condition:raise ValueError(message)

def canonical_icon(root):
    icon=root/"resources/windows/AppIcon.ico"
    raw=icon.read_bytes()
    require(hashlib.sha256(raw).hexdigest()==ICON_SHA256,"Wrong canonical MooTool Windows icon")
    require(struct.unpack_from("<HHH",raw)==(0,1,1),"Unexpected canonical ICO")
    w,h,c,res,planes,bits,size,offset=struct.unpack_from("<BBBBHHII",raw,6)
    require((w,h,c,res,planes,bits)==(128,128,0,0,1,32) and offset+size==len(raw),"Invalid canonical ICO entry")
    return raw,raw[6:18],raw[offset:]

def verify_pe_icon(exe,root):
    icon,entry,pixels=canonical_icon(root)
    raw=exe.read_bytes()
    require(len(raw)<64*1024*1024 and raw[:2]==b"MZ","Invalid PE launcher")
    pe=struct.unpack_from("<I",raw,0x3c)[0]
    require(raw[pe:pe+4]==b"PE\0\0","Invalid PE signature")
    machine,nsections=struct.unpack_from("<HH",raw,pe+4)
    optsize=struct.unpack_from("<H",raw,pe+20)[0];opt=pe+24
    require(machine==0x8664 and struct.unpack_from("<H",raw,opt)[0]==0x20b and optsize>=136 and 0<nsections<=96,"Expected x64 PE32+ launcher")
    rva,size=struct.unpack_from("<II",raw,opt+112+16)
    require(rva and 0<size<16*1024*1024,"Missing/bounded PE resource directory")
    sections=[]
    for i in range(nsections):
        offset=opt+optsize+40*i
        vsize,va,rsize,rptr=struct.unpack_from("<IIII",raw,offset+8)
        sections.append((va,vsize,rptr,rsize))
    def translate(addr,n):
        matches=[p+addr-va for va,vs,p,rs in sections if 0<=addr-va and addr-va+n<=rs and p+addr-va+n<=len(raw)]
        require(len(matches)==1,"Invalid/ambiguous PE resource mapping")
        return matches[0]
    base=translate(rva,size)
    def read_rel(offset,n):
        require(0<=offset and offset+n<=size,"Resource directory outside bounds")
        return raw[base+offset:base+offset+n]
    def directory(offset):
        head=read_rel(offset,16);named,count=struct.unpack_from("<HH",head,12)
        require(named+count<=4096,"Oversized resource directory")
        items={}
        for i in range(named+count):
            key,target=struct.unpack("<II",read_rel(offset+16+8*i,8))
            if key&0x80000000:continue
            require(key not in items,"Duplicate PE resource ID")
            items[key]=(bool(target&0x80000000),target&0x7fffffff)
        return items
    def subdir(items,key):
        require(key in items and items[key][0],"Missing PE resource directory")
        return directory(items[key][1])
    def leaves(items):
        result={}
        for lid,(isdir,off) in items.items():
            require(not isdir,"Unexpected nested PE language resource")
            addr,n,_,reserved=struct.unpack("<IIII",read_rel(off,16))
            require(reserved==0 and n>0 and n<=16*1024*1024 and rva<=addr and addr+n<=rva+size,"Invalid resource data")
            ptr=translate(addr,n);result[lid]=raw[ptr:ptr+n]
        require(bool(result),"Resource has no language")
        return result
    types=directory(0);groups=subdir(types,14);icons=subdir(types,3)
    matches=[]
    for gid in groups:
        group=leaves(subdir(groups,gid))
        # Every language variant in the selected launcher icon group must match.
        ids=set()
        for data in group.values():
            if len(data)!=20 or data[:6]!=icon[:6] or data[6:18]!=entry:break
            ids.add(struct.unpack_from("<H",data,18)[0])
        else:
            if len(ids)==1:
                rid=ids.pop()
                if all(x==pixels for x in leaves(subdir(icons,rid)).values()):
                    matches.append((gid,rid))
    require(len(matches)==1 and len(groups)==1,"PE launcher icon is absent, ambiguous or not the canonical MooTool brand")
    return {"canonicalIcoSha256":ICON_SHA256,"launcherSha256":hashlib.sha256(raw).hexdigest(),"groupId":matches[0][0],"resourceId":matches[0][1],"iconPayloadSha256":hashlib.sha256(pixels).hexdigest()}
