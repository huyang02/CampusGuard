const fs=require('node:fs')
const path=require('node:path')
const base=path.join(__dirname,'..','miniprogram')
const read=p=>fs.readFileSync(path.join(base,p),'utf8')
const pages=JSON.parse(read('app.json')).pages.map(p=>p.split('/')[1])
const css=read('app.wxss').replace(/@import "\.\/(styles\/[\w-]+\.wxss)";/g,(_,file)=>read(file)).replace('page{','.screen{').replace(/(-?\d+(?:\.\d+)?)rpx/g,'calc($1 * var(--u))').replace(/\bview\b/g,'div').replace(/\bimage(?=\s*[{,.])/g,'img')
function convert(page){
  return read('pages/'+page+'/index.wxml')
    .replaceAll('src="/assets/campus-guard-black.svg"','src="'+assets['/assets/campus-guard-black.svg']+'"')
    .replaceAll('src="/assets/campus-guard.svg"','src="'+assets['/assets/campus-guard.svg']+'"')
    .replace('<include src="../../utils/feedback.wxml"/>',()=>read('utils/feedback.wxml'))
    .replace(/<map (.*?)><\/map>/g,'<div $1>微信地图 · 请在小程序内查看</div>')
    .replaceAll(' password="true"',' type="password"').replaceAll('form-type="submit"','type="submit"')
    .replaceAll('wx:for','data-for').replaceAll('wx:if','data-if').replaceAll('wx:else','data-else')
    .replaceAll('bindtap','data-tap').replaceAll('<view','<div').replaceAll('</view','</div')
    .replace(/<(\/?)text\b/g,'<$1span').replaceAll('<image ','<img ').replaceAll('</image>','')
}
const assets={}
for(const k of ['before','after','campus-guard','campus-guard-black']){
 const file='/assets/'+k+'.svg'
 assets[file]='data:image/svg+xml;base64,'+Buffer.from(read(file)).toString('base64')
}
const templates=pages.map(p=>'<template id="'+p+'">'+convert(p)+'</template>').join('')
const modules={
  './deadlines':'pages/dispatch/deadlines.js',
  '../utils/order-summary':'utils/order-summary.js','../../utils/order-summary':'utils/order-summary.js',
  '../../utils/work-panel':'utils/work-panel.js',
  './navigation':'pages/home/navigation.js','../../utils/page-navigation':'utils/page-navigation.js',
  '../../api/evidence':'api/evidence.js','../../api/live':'api/live.js','./personal':'api/personal.js','./route-layout':'api/route-layout.js',
  './statistics':'api/statistics.js','./list-page':'api/list-page.js','./inbox':'api/inbox.js','./subscriptions':'api/subscriptions.js','./task-model':'api/task-model.js',
  './account':'api/account.js','./security':'api/security.js','./dashboard':'api/dashboard.js','./point-changes':'api/point-changes.js','./drafts':'api/drafts.js',
  '../../api/inspection':'api/inspection.js','../../utils/ui':'utils/ui.js','../utils/util':'utils/util.js',
  '../utils/list-fade':'utils/list-fade.js','../../utils/list-fade':'utils/list-fade.js',
  '../../api/order-map':'api/order-map.js','./geo':'api/geo.js','./campus':'api/campus.js','../../api/campus':'api/campus.js',
  '../utils/filter-sheet':'utils/filter-sheet.js','../../utils/filter-sheet':'utils/filter-sheet.js',
  '../utils/feedback':'utils/feedback.js','../../utils/feedback':'utils/feedback.js',
  './choose-photo':'api/choose-photo.js',
  './transport':'api/transport.js','./session-cache':'api/session-cache.js','./diagnostics':'api/diagnostics.js','./receipts':'api/receipts.js'
}
const code=Object.entries(modules).map(([k,file])=>'modules['+JSON.stringify(k)+']=(function(module){'+read(file)+'\nreturn module.exports})({})').reverse().join(';\n')
const factories=pages.map(k=>{
  const shared=['dispatch','intake'].includes(k)
  const code=read('pages/'+k+(shared?'/controller.js':'/index.js'))
  return k+':function(Page){'+(shared?'const module={};'+code+'\nPage(module.exports())':code)+'\n}'
}).join(',')
const html=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>校安巡检 · 交互演示</title>
<style>*{box-sizing:border-box}body{background:#dfe3e9;margin:0;display:grid;place-items:center;min-height:100vh}
.screen{--u:min(.13333333vw,.536px);width:min(402px,100vw);height:min(874px,100dvh);position:relative;overflow:hidden;transform:translateZ(0);border-radius:36px;box-shadow:0 22px 65px #12162023}
main{overflow:auto;height:calc(100% - 50px);scrollbar-width:none}header{height:50px;display:flex;align-items:center;justify-content:space-between;padding:0 20px;font-size:14px;font-weight:600}
header span{color:#63636a;font-size:12px}header b,[data-tap]{cursor:pointer}
[bindlongpress]{user-select:none;-webkit-touch-callout:none}block{display:contents}button,textarea{border:0;font:inherit;cursor:pointer}button{appearance:none;display:block}textarea{resize:none;cursor:text}img{object-fit:cover;display:block}
${css}
.app{min-height:100%;padding-bottom:118px}
.screen .cue-host{top:62px}.screen .query-mask{top:50px}
#toast{position:absolute;z-index:20;bottom:108px;left:50%;transform:translateX(-50%);background:#111114ed;color:white;white-space:nowrap;max-width:95%;font-size:14px;padding:12px 18px;border-radius:24px}
dialog{border:none;background:#111114e8;width:100%;max-width:650px;padding:18px;border-radius:20px}dialog img{width:100%;max-height:78vh;object-fit:contain}
[hidden]{display:none!important}@media(max-width:430px){.screen{border-radius:0;height:100dvh;width:100vw;--u:.13333333vw}}
</style><div class="screen"><header><b>校安巡检</b><span>本地演示</span></header><main></main><div id="toast" hidden></div></div>
<dialog><img alt="现场照片"><button>关闭大图</button></dialog>${templates}
<script>
const assets=${JSON.stringify(assets)}
const modules={}, require=k=>modules[k==='../../api/transport'?'./transport':k]
${code}
modules['../../api/list-page']=modules['./list-page']
const factories={${factories}}
${fs.readFileSync(path.join(__dirname,'browser-runtime.js'),'utf8')}
</script></html>`
fs.writeFileSync(path.join(base,'../design/玻璃导航预览.html'),html.replace(/\r\n/g,'\n'))
