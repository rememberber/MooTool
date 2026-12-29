#!/usr/bin/env python3
"""Fail closed when locked runtime dependencies, vendored hashes or notices drift."""
import argparse
import hashlib
import json
import pathlib
import re
import subprocess

ROOT = pathlib.Path(__file__).resolve().parent.parent
RESOURCES = ROOT / 'Sources/MooToolNextCore/Resources'
parser = argparse.ArgumentParser()
parser.add_argument('--app', type=pathlib.Path, help='verify the actual sealed/mounted app resource copy')
args = parser.parse_args()

def require(condition, message):
    if not condition:
        raise SystemExit(message)

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def read(name):
    return json.loads((RESOURCES / name).read_text())

def file_by_name(root, name):
    found = [p for p in root.rglob(name) if p.is_file() and p.name == name and not p.is_symlink()]
    require(len(found) == 1, f'Expected exactly one {name} in {root}; got {len(found)}')
    require(found[0].stat().st_size > 0, f'Empty dependency resource: {name}')
    return found[0]

parser_packages = read('parser-versions.json')
formatter = read('formatter-versions.json')
crypto = read('sm2-versions.json')
parser_licenses = {
    'jsonpath-plus':'jsonpath-plus-LICENSE.txt','jsep':'jsep-LICENSE.txt',
    '@jsep-plugin/assignment':'@jsep-plugin-assignment-LICENSE.txt',
    '@jsep-plugin/regex':'@jsep-plugin-regex-LICENSE.txt',
    'fast-xml-parser':'fast-xml-parser-LICENSE.txt','fast-xml-builder':'fast-xml-builder-LICENSE.txt',
    '@nodable/entities':'nodable-entities-LICENSE.txt','is-unsafe':'is-unsafe-LICENSE.txt',
    'path-expression-matcher':'path-expression-matcher-LICENSE.txt','strnum':'strnum-LICENSE.txt',
    'xml-naming':'xml-naming-LICENSE.txt','anynum':'anynum-LICENSE.txt'
}
formatter_licenses = {
    '@prettier/plugin-xml':'@prettier-plugin-xml-LICENSE','@xml-tools/parser':'@xml-tools-parser-LICENSE',
    'chevrotain':'chevrotain-LICENSE.txt','prettier':'prettier-LICENSE','prettier-plugin-java':'prettier-plugin-java-LICENSE',
    'regexp-to-ast':'regexp-to-ast-LICENSE','web-tree-sitter':'web-tree-sitter-LICENSE'
}
crypto_licenses = {
    'sm-crypto-v2':'sm-crypto-v2-LICENSE.txt','@noble/curves':'@noble-curves-LICENSE.txt',
    '@noble/hashes':'@noble-hashes-LICENSE.txt','@noble/ciphers':'@noble-ciphers-LICENSE.txt'
}
for packages, names in ((parser_packages,parser_licenses),(formatter['packages'],formatter_licenses),(crypto['packages'],crypto_licenses)):
    require(len(packages)==len(names) and {p['name'] for p in packages} == set(names), 'Unexpected runtime dependency set')
    for package in packages:
        require(re.fullmatch(r'\d+\.\d+\.\d+',package['version']) is not None, f"Not an exact version: {package}")
        require(package['license'] in {'MIT','Apache-2.0'}, f"Unreviewed license: {package}")
xml_packages=[p for p in parser_packages if 'integrity' in p]
require(len(xml_packages)==8,'Incomplete locked XML inventory')
for vendor, packages in (('formatters',formatter['packages']),('sm2',crypto['packages']),('xml-parser',xml_packages)):
    locked=json.loads((ROOT/'vendor'/vendor/'package-lock.json').read_text())['packages']
    for p in packages:
        exact=locked.get('node_modules/'+p['name'],{})
        require(exact.get('version') == p['version'] and exact.get('integrity') == p['integrity'] and p['integrity'].startswith('sha512-'), f"Lock mismatch: {p['name']}")
    # The SM2 build lists every runtime source input, not just top-level imports.
    if vendor == 'sm2':
        for source in crypto['sourceInputs']:
            if source.startswith('node_modules/'):
                require(any(source.startswith('node_modules/'+p['name']+'/') for p in packages), f'Unreviewed source input {source}')
        require('native-crypto:no-node-crypto' in crypto['sourceInputs'], 'Missing native-only entropy fallback gate')
    if vendor == 'xml-parser':
        main=next(p for p in packages if p['name']=='fast-xml-parser')
        for source in main['sourceInputs']:
            if source.startswith('node_modules/'):
                require(any(source.startswith('node_modules/'+p['name']+'/') for p in packages),f'Unreviewed XML source input {source}')
bundles = {'ReformatTools.js':formatter['bundleSHA256'],'sm2.js':crypto['bundleSHA256']}
for p in parser_packages:
    if 'bundleSHA256' in p:
        bundles[p['name']+'.js']=p['bundleSHA256']
require(set(bundles)=={'ReformatTools.js','sm2.js','jsonpath-plus.js','fast-xml-parser.js'}, 'Incomplete bundle integrity inventory')
for name, expected in bundles.items():
    require(re.fullmatch(r'[0-9a-f]{64}',expected) is not None and digest(file_by_name(RESOURCES,name)) == expected, f'Vendored bundle integrity mismatch: {name}')
notices=set(parser_licenses.values())|set(formatter_licenses.values())|set(crypto_licenses.values())|{'prettier-THIRD-PARTY-NOTICES.md'}
metadata={'parser-versions.json','formatter-versions.json','sm2-versions.json'}
source_files={name:file_by_name(RESOURCES,name) for name in notices|metadata|set(bundles)}
pin=json.loads((ROOT/'Package.resolved').read_text())['pins']
require(len(pin)==1 and pin[0].get('identity')=='yams' and pin[0].get('location')=='https://github.com/jpsim/Yams.git', 'Unexpected Swift dependency')
state=pin[0]['state']
require(re.fullmatch(r'\d+\.\d+\.\d+',state['version']) and re.fullmatch(r'[a-f0-9]{40}',state['revision']), 'Invalid exact Swift dependency pin')
require(f'exact: "{state["version"]}"' in (ROOT/'Package.swift').read_text(), 'Yams dependency pin differs from manifest')
if args.app:
    app_resources=args.app/'Contents/Resources'
    # SwiftPM's native and Xcode build systems may emit different bundle layouts.
    # Search only the exact sealed core bundle, require each resource once and
    # compare every byte, regardless of whether resources live directly in the
    # bundle or under Contents/Resources. No fallback to the source tree.
    installed=app_resources/'MooToolNextNative_MooToolNextCore.bundle'
    require(installed.is_dir() and not installed.is_symlink(), 'Missing genuine sealed SwiftPM core bundle')
    for name, source in source_files.items():
        require(digest(file_by_name(installed,name))==digest(source),f'Packaged resource differs: {name}')
    checkout=ROOT/'.build/checkouts/Yams'
    revision=subprocess.check_output(['git','-C',str(checkout),'rev-parse','HEAD'],text=True).strip()
    require(revision==state['revision'],'Yams checkout revision differs')
    for name,source in [('Yams-LICENSE.txt',checkout/'LICENSE'),('MooTool-LICENSE.txt',ROOT/'LICENSE.txt')]:
        require(digest(file_by_name(app_resources,name))==digest(source),f'Packaged license differs: {name}')
    require(not any(installed.rglob('sm-crypto-LICENSE.txt')) and not any(installed.rglob('jsbn-LICENSE.txt')),'Obsolete SM2 runtime notices still packaged')
print(f'PASS: {len(parser_packages)+len(formatter["packages"])+len(crypto["packages"])} npm runtime versions, Yams {state["version"]}, {len(bundles)} vendored hashes, {len(notices)} scoped dependency notices'+(' and exact packaged resource copies' if args.app else ''))
