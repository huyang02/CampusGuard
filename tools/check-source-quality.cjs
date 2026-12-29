// Static regression checks for first-party modules. Run from the repository root after npm ci in admin-web.
const fs=require('node:fs')
const path=require('node:path')
const ts=require('../admin-web/node_modules/typescript')
const read=file=>fs.readFileSync(file,'utf8')
function sources(root){
  return fs.readdirSync(root,{withFileTypes:true}).flatMap(item=>{
    const file=path.join(root,item.name)
    if(item.name==='node_modules')return []
    return item.isDirectory()?sources(file):/\.(js|ts|vue|java)$/.test(file)?[file]:[]
  })
}
const problems=[],graph=new Map(),bodies=new Map()
const front=[...sources('miniprogram'),...sources('admin-web/src')]
const server=sources('server/campus-api/src/main/java')
function empty(fn){
  return fn&&(ts.isArrowFunction(fn)||ts.isFunctionExpression(fn))&&ts.isBlock(fn.body)&&!fn.body.statements.length
}
for(const file of front){
  const raw=read(file)
  const text=file.endsWith('.vue')?raw.match(/<script[^>]*>([\s\S]*?)<\/script>/)?.[1]||'':raw
  const tree=ts.createSourceFile(file,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS)
  const fail=(node,reason)=>problems.push(file+' line '+(tree.getLineAndCharacterOfPosition(node.getStart()).line+1)+' '+reason)
  const links=[]
  graph.set(file,links)
  function link(node){
    if(!node||!ts.isStringLiteral(node)||!node.text.startsWith('.'))return
    const base=path.join(path.dirname(file),node.text)
    if(base.endsWith('.svg?inline')){
      const asset=base.slice(0,-'?inline'.length)
      if(!fs.existsSync(asset)||!fs.statSync(asset).isFile())fail(node,'missing inline SVG')
      return
    }
    if(/\.(css|json)$/.test(base))return
    const target=[base,base+'.ts',base+'.js'].find(p=>front.includes(p))
    if(target)links.push(target)
    // Only the temporary phone tunnel generates this file. A clean checkout has none.
    else if(file===path.join('miniprogram','api','transport.js')&&node.text==='./phone-local')return
    else fail(node,'missing local module')
  }
  function visit(node){
    if(ts.isCatchClause(node)&&!node.block.statements.length)fail(node,'empty catch')
    if(ts.isImportDeclaration(node)||ts.isExportDeclaration(node))link(node.moduleSpecifier)
    if(ts.isCallExpression(node)){
      const name=node.expression.getText(tree)
      if(name==='require'||name==='import')link(node.arguments[0])
      if(name.endsWith('.catch')&&empty(node.arguments[0])||name.endsWith('.then')&&empty(node.arguments[1]))fail(node,'empty rejection')
    }
    if(ts.isPropertyAssignment(node)&&node.name.getText(tree)==='fail'&&empty(node.initializer))fail(node,'empty fail callback')
    ts.forEachChild(node,visit)
  }
  visit(tree)
}
for(const file of server){
  const java=read(file)
  if(/catch\s*\([^)]*\)\s*\{(?:\s|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*\}/.test(java))problems.push(file+' empty catch')
  if(/printStackTrace\s*\(|System\.(out|err)\.print/.test(java))problems.push(file+' unstructured output')
}
for(const file of [...front,...server]){
  const content=read(file).replace(/\r\n/g,'\n').trim()
  // Identical component entry files can resolve ./controller to different modules.
  const signature=JSON.stringify([content,graph.get(file)])
  if(bodies.has(signature))problems.push(file+' duplicates '+bodies.get(signature))
  bodies.set(signature,file)
}
const visited=new Set()
function visitFile(file){
  if(visited.has(file))return
  visited.add(file)
  if(!graph.has(file))problems.push(file+' missing entry')
  for(const target of graph.get(file)||[])visitFile(target)
  if(file.endsWith('.js')){
    const config=file.slice(0,-3)+'.json'
    if(fs.existsSync(config)){
      const components=JSON.parse(read(config)).usingComponents||{}
      for(const value of Object.values(components)){
        if(value.startsWith('.'))visitFile(path.join(path.dirname(file),value+'.js'))
        if(value.startsWith('/'))visitFile(path.join('miniprogram',value+'.js'))
      }
    }
  }
}
visitFile(path.normalize('admin-web/src/main.ts'))
visitFile(path.normalize('miniprogram/app.js'))
for(const page of JSON.parse(read('miniprogram/app.json')).pages)visitFile(path.join('miniprogram',page+'.js'))
for(const file of graph.keys())if(!visited.has(file))problems.push(file+' unreachable from declared entries')
console.log('Checked',front.length,'Web and mini program modules and',server.length,'Java files')
if(problems.length){console.error(problems.join('\n'));process.exitCode=1}
else console.log('PASS module reachability, whole-file duplicates and empty exception handlers')
