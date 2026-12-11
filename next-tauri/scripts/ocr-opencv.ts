import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { Plugin } from 'vite'

const require = createRequire(import.meta.url)
const moduleId = '\0mootool-ocr-opencv'

export function ocrOpenCv(): Plugin {
  return {
    name: 'mootool-ocr-opencv',
    resolveId(id) {
      if (id === 'virtual:ocr-opencv') return moduleId
    },
    load(id) {
      if (id !== moduleId) return
      let source = readFileSync(require.resolve('@techstark/opencv-js'), 'utf8')
      // The pinned Emscripten build generates JS wrappers for native calls.
      // Use closures for the same conversions and destructor order under CSP.
      const wrappers: [RegExp, string][] = [
        [/return new Function\("body",[\s\S]+?\)\(body\)/, 'return function(...args){return body.apply(this,args)}'],
        [/return new Function\("dynCall","rawFunction",body\)\(dynCall,rawFunction\)/, 'return function(...args){return dynCall(rawFunction,...args)}'],
        [/function craftInvokerFunction\(humanName,argTypes,classType,cppInvokerFunc,cppTargetFunc\)[\s\S]+?(?=function heap32VectorToArray)/, embindInvoker],
        [/function __emval_get_method_caller\(argCount,argTypes\)[\s\S]+?(?=function __emval_get_property)/, embindMethodCaller]
      ]
      for (const [pattern, replacement] of wrappers) {
        if (!pattern.test(source)) throw new Error('The pinned OpenCV Embind wrapper has changed')
        source = source.replace(pattern, replacement)
      }
      if (/\b(?:new Function|new_\(Function|eval\()/.test(source)) throw new Error('OpenCV uses unexpected dynamic code')
      return `const module = { exports: {} }; (function() { ${source}\n }).call(globalThis); export default module.exports;`
    }
  }
}

const embindInvoker = `
function craftInvokerFunction(humanName, argTypes, classType, invoker, target) {
  if (argTypes.length < 2) throwBindingError('argTypes array size mismatch');
  const method = argTypes[1] !== null && classType !== null;
  const wireTypes = argTypes.slice(method ? 1 : 2);
  const needsStack = argTypes.slice(1).some(type => type !== null && type.destructorFunction === undefined);
  return function (...args) {
    if (args.length !== argTypes.length - 2) {
      throwBindingError('function ' + humanName + ' called with ' + args.length + ' arguments, expected ' + (argTypes.length - 2));
    }
    const destructors = needsStack ? [] : null;
    const inputs = method ? [this, ...args] : args;
    const wired = wireTypes.map((type, index) => type.toWireType(destructors, inputs[index]));
    const value = invoker(target, ...wired);
    if (destructors) runDestructors(destructors);
    else wireTypes.forEach((type, index) => { if (type.destructorFunction !== null) type.destructorFunction(wired[index]); });
    if (argTypes[0].name !== 'void') return argTypes[0].fromWireType(value);
  };
}
`

const embindMethodCaller = `
function __emval_get_method_caller(argCount, argTypes) {
  const [returnType, ...argumentTypes] = __emval_lookupTypes(argCount, argTypes);
  return __emval_addMethodCaller(function (handle, name, destructors, pointer) {
    let offset = 0;
    const args = argumentTypes.map(type => {
      const value = type.readValueFromPointer(pointer + offset);
      offset += type.argPackAdvance;
      return value;
    });
    const value = handle[name](...args);
    argumentTypes.forEach((type, index) => { if (type.deleteObject) type.deleteObject(args[index]); });
    if (!returnType.isVoid) return returnType.toWireType(destructors, value);
  });
}
`
