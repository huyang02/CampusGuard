<script setup lang="ts">
import {computed,ref,shallowRef,onMounted,onUnmounted,nextTick} from 'vue'
import {ElButton,ElInput,ElIcon,ElPagination} from 'element-plus'
import 'element-plus/es/components/pagination/style/css'
import {OfficeBuilding,Location,Search,Refresh,Printer} from '@element-plus/icons-vue'
import {request,HttpError,type Area,type User,type Page} from './api'
import {all,mutation,problem} from './planning'

type Region=Area & {code:string;version:number}
type Point={id:string;areaId:string;code:string;name:string;version:number;qrVersion:number;enabled:boolean;latitude?:number;longitude?:number}
type Impact={routes:number;plans:number;tasks:number;reports:number;orders:number;drafts:number}
type Label={version:number;qrVersion:number;pointId:string;qrContent:string}
const props=defineProps<{user:User}>()
const emit=defineEmits<{expired:[message:string]}>()
const can=(action:string)=>props.user.permissions.includes('campus:'+action)
const areas=shallowRef<Region[]>([]),points=shallowRef<Point[]>([])
const page=ref(1),size=20,total=ref(0),list=ref<HTMLElement>()
let firstId=''
const regionId=ref(''),pointId=ref(''),query=ref(''),filter=ref('all')
const region=computed(()=>index.value.get(regionId.value)?.item)
const hierarchy=computed(()=>{
  const tree:{item:Region;path:string;depth:number}[]=[]
  const children=new Map<string,Region[]>()
  for(const a of areas.value){
    const parent=a.parentId||''
    if(!children.has(parent))children.set(parent,[])
    children.get(parent)!.push(a)
  }
  function visit(key:string,prefix:string,depth:number){
    for(const a of children.get(key)||[]){
      const node={item:a,path:prefix+a.name,depth}
      tree.push(node)
      visit(a.id,node.path+' / ',depth+1)
    }
  }
  visit('','',0)
  return tree
})
const index=computed(()=>new Map(hierarchy.value.map(n=>[n.item.id,n])))
function path(id:string){return index.value.get(id)?.path||'#'+id}
const selected=computed(()=>points.value.find(p=>p.id===pointId.value)||points.value[0])
const titles={area:'新增区域',areaName:'区域改名',point:'新增点位',rename:'修改点位名称',location:'标定位置',disable:'停用点位',enable:'重新启用',reissue:'换发新码',label:'当前标签'}
type Mode=keyof typeof titles
const mode=ref<Mode>(),busy=ref(false),saving=ref(false),error=ref(''),notice=ref('')
const code=ref(''),name=ref(''),reason=ref(''),lat=ref(''),lng=ref(''),remove=ref(false)
const impact=ref<Impact>(),image=ref(''),dialog=ref<HTMLDialogElement>()
const blocked=computed(()=>{const v=impact.value;return !v||!!(v.tasks+v.orders+v.reports+v.routes+v.plans)})
const areaForm=computed(()=>['area','areaName','point'].includes(mode.value||''))
const creating=computed(()=>mode.value==='area'||mode.value==='point')
const send=mutation()
const controller=new AbortController()
const signal=controller.signal
let listing:AbortController|undefined,preview:AbortController|undefined
let timer:ReturnType<typeof setTimeout>|undefined
const reading=ref(false),treeBusy=ref(false)
const retry=ref<{page:number;tree:boolean}>()
let renderedContent=''
function clearLabel(){
  renderedContent=image.value=''
}
function cancel(){
  if(saving.value)return false
  if(mode.value&&mode.value!=='label'&&!confirm('放弃本次操作？'))return false
  close()
  return true
}
defineExpose({cancel})
function close(){
  if(saving.value)return
  preview?.abort()
  reading.value=false
  dialog.value?.close()
  mode.value=undefined
  clearLabel()
  error.value=''
}
function fail(e:unknown){
  if(signal.aborted)return
  if(e instanceof HttpError&&(e.status===401||e.status===403)){
    areas.value=[];points.value=[];total.value=0
    clearLabel()
  }
  error.value=e instanceof Error&&e.name==='Error'?problem(e,msg=>emit('expired',msg)):'读取失败，请重试'
}
async function load(n=1,tree=false){
  clearTimeout(timer)
  listing?.abort()
  const read=listing=new AbortController()
  const {signal}=read
  treeBusy.value=tree
  busy.value=true
  error.value=''
  retry.value=undefined
  const params=new URLSearchParams({page:String(n),size:String(size)})
  if(regionId.value)params.set('areaId',regionId.value)
  if(filter.value!=='all')params.set('enabled',String(filter.value==='on'))
  if(query.value.trim())params.set('search',query.value.trim())
  if(firstId)params.set('firstId',firstId)
  try{
    const [regions,data]=await Promise.all([
      tree?all<Region>('/catalog/areas',signal):areas.value,
      request<Page<Point>>('/points?'+params,{signal})])
    if(signal.aborted)return false
    areas.value=regions
    if(n>1&&!data.items.length&&data.total<=(n-1)*size)
      return load(Math.max(1,Math.ceil(data.total/size)))
    if(!data.items.some(p=>p.id===pointId.value))pointId.value=''
    page.value=n
    total.value=data.total
    points.value=data.items
    await nextTick()
    if(signal.aborted)return false
    if(list.value)list.value.scrollTop=0
    return true
  }catch(e){
    if(!signal.aborted){
      read.abort()
      retry.value={page:n,tree}
      fail(e)
    }
    return false
  }finally{
    if(listing===read)busy.value=treeBusy.value=false
  }
}
function filterPoints(delay=false){
  clearTimeout(timer)
  listing?.abort()
  retry.value=undefined
  pointId.value=firstId=notice.value=error.value=''
  points.value=[]
  total.value=0
  busy.value=true
  if(delay)timer=setTimeout(()=>void load(),220)
  else void load()
}
function choose(id:string){
  regionId.value=id
  query.value=''
  filter.value='all'
  filterPoints()
}
async function label(p:Point,signal:AbortSignal){
  const data=await request<Label>('/points/'+p.id+'/label?version='+p.version,{signal})
  signal.throwIfAborted()
  if(data.pointId!==p.id||data.version!==p.version||data.qrVersion!==p.qrVersion||!data.qrContent)
    throw new Error('标签版本已变化，请关闭后刷新')
  if(image.value&&renderedContent===data.qrContent)return
  const qr=await import('qrcode')
  signal.throwIfAborted()
  const url=await qr.toDataURL(data.qrContent,{width:480,margin:4,errorCorrectionLevel:'M'})
  signal.throwIfAborted()
  renderedContent=data.qrContent
  image.value=url
}
async function begin(key:Mode){
  if(saving.value||busy.value)return
  const p=selected.value
  mode.value=key
  if(key!=='label')notice.value=''
  clearLabel()
  code.value=reason.value=error.value=''
  name.value=key==='areaName'?region.value!.name:key==='rename'?p!.name:''
  remove.value=false
  lat.value=String(p?.latitude??'')
  lng.value=String(p?.longitude??'')
  impact.value=undefined
  await nextTick()
  if(signal.aborted||mode.value!==key)return
  dialog.value?.showModal()
  if(key==='disable'||key==='label')await readDialog()
}
async function readDialog(print=false){
  const p=selected.value
  if(!p||reading.value||saving.value)return
  const read=preview=new AbortController()
  const {signal}=read
  reading.value=true
  error.value=''
  try{
    if(mode.value==='disable'){
      const result=await request<Impact>('/points/'+p.id+'/impact',{signal})
      if(!signal.aborted)impact.value=result
    }else if(mode.value==='label'){
      await label(p,signal)
      await nextTick()
      signal.throwIfAborted()
      const img=dialog.value?.querySelector('img')
      if(!img)throw new Error('标签图片未加载，请重试')
      await img.decode()
      if(print&&!signal.aborted&&dialog.value?.open)window.print()
    }
  }catch(e){
    if(!signal.aborted){
      clearLabel()
      fail(e)
    }
  }finally{if(!signal.aborted)reading.value=false}
}
async function submit(){
  const key=mode.value
  if(!key||key==='label'||saving.value||(key==='disable'&&blocked.value))return
  const a=region.value,p=selected.value
  const data:Record<string,unknown>={}
  let url=''
  if(creating.value){
    url=key==='area'?'/areas':'/points'
    data[key==='area'?'parentId':'areaId']=a!.id
    data.code=code.value.trim()
    data.name=name.value.trim()
  }else{
    const isArea=key==='areaName'
    const object=isArea?a!:p!
    url=(isArea?'/areas/':'/points/')+object.id+'/'+(isArea?'rename':key)
    data.version=object.version
    if(isArea||key==='rename')data.name=name.value.trim()
    if(key==='location'){
      if(remove.value)data.clear=true
      else{data.latitude=Number(lat.value);data.longitude=Number(lng.value)}
    }else data.reason=reason.value.trim()
  }
  saving.value=true
  error.value=''
  try{
    const result=await send<{id?:string;qrVersion?:number}>(url,data,signal)
    if(signal.aborted)return
    saving.value=false
    close()
    if(key==='area'){
      regionId.value=result.id!
      pointId.value=firstId=query.value=''
      filter.value='all'
    }
    if(!isAreaMode(key)){
      query.value='';filter.value='all';pointId.value=firstId=result.id||p!.id
    }
    notice.value=key==='reissue'?'已换发第 '+result.qrVersion+' 版，请打印并替换现场旧标签':titles[key]+'成功'
    points.value=[]
    total.value=0
    if(isAreaMode(key))areas.value=[]
    const loaded=await load(1,isAreaMode(key))
    if(loaded&&(key==='point'||key==='reissue')&&selected.value?.id===pointId.value)await begin('label')
  }catch(e){fail(e)}
  finally{saving.value=false}
}
function isAreaMode(key:Mode){return key==='area'||key==='areaName'}
onMounted(()=>load(1,true))
onUnmounted(()=>{clearTimeout(timer);listing?.abort();preview?.abort();controller.abort();clearLabel()})
</script>

<template>
<main class="shell catalog">
  <div class="titlebar">
    <div><h1>区域与点位</h1><p>{{user.grants.map(g=>g.areaName).join('、')}}</p></div>
    <ElButton :icon="Refresh" :loading="busy" @click="notice='';load(page,true)">刷新</ElButton>
  </div>
  <p v-if="notice" class="result" role="status">{{notice}}</p>
  <p v-if="error&&!mode" class="error" role="alert">{{error}}
    <span v-if="points.length">仍显示上次查询结果。</span>
    <ElButton v-if="retry" text @click="load(retry.page,retry.tree)">重试读取</ElButton>
  </p>
  <div class="layout">
    <section class="panel tree" aria-label="区域目录">
      <div class="bar"><h2>区域目录</h2><span>{{areas.length}} 个区域</span></div>
      <div class="nodes">
        <button :disabled="treeBusy||!areas.length" @click="choose('')" :aria-pressed="!region">全部辖区</button>
        <button v-for="n in hierarchy" :key="n.item.id" :disabled="treeBusy" @click="choose(n.item.id)" :aria-pressed="regionId===n.item.id"
          :style="{paddingLeft:16+18*n.depth+'px'}">
          <ElIcon v-if="n.item.type!=='floor'"><OfficeBuilding/></ElIcon>{{n.item.name}}
        </button>
      </div>
      <div v-if="region" class="maintenance" :inert="busy||!!retry">
        <small>{{region.code}} · {{region.name}}</small>
        <div class="actions">
          <ElButton v-if="can('area:edit')" @click="begin('areaName')">区域改名</ElButton>
          <ElButton v-if="can('area:edit')&&region.type!=='floor'" type="primary" @click="begin('area')">{{region.type==='campus'?'新增楼栋':'新增楼层'}}</ElButton>
          <ElButton v-if="can('point:edit')&&can('point:print')&&region.type==='floor'" type="primary" @click="begin('point')">新增点位</ElButton>
        </div>
      </div>
      <p v-else class="tip">选择楼栋可新增楼层，选择楼层可新增点位。</p>
    </section>
    <section class="panel directory" aria-label="点位列表">
      <div class="bar"><h2>巡检点位</h2><span aria-live="polite">{{busy?'读取中…':retry&&!points.length?'读取失败':'共 '+total+' 处'}}</span></div>
      <div class="filters">
        <ElInput v-model="query" :prefix-icon="Search" placeholder="地点、名称或编码" clearable maxlength="100"
          :disabled="treeBusy||!areas.length" @input="filterPoints(true)"/>
        <select v-model="filter" aria-label="点位状态" :disabled="treeBusy||!areas.length" @change="filterPoints()"><option value="all">全部状态</option><option value="on">启用中</option><option value="off">已停用</option></select>
      </div>
      <div ref="list" class="nodes" :aria-busy="busy">
        <button v-for="p in points" :key="p.id" :disabled="busy" :aria-pressed="selected?.id===p.id" @click="pointId=p.id;notice=''">
          <span class="badge" :class="{completed:p.enabled}">{{p.enabled?'启用中':'已停用'}}</span>
          <strong>{{p.name}}</strong><small>{{path(p.areaId)}} · {{p.code}}</small>
        </button>
      </div>
      <p class="tip" v-if="!busy&&!error&&!points.length">当前范围没有匹配点位</p>
      <ElPagination v-if="total>size" layout="prev, pager, next" size="small" :pager-count="5" :disabled="busy"
        :total="total" :page-size="size" :current-page="page" @current-change="(n:number)=>load(n)"/>
    </section>
    <section class="panel info" aria-label="点位详情" :inert="busy||!!retry">
      <template v-if="selected">
        <small><ElIcon><Location/></ElIcon> {{path(selected.areaId)}}</small>
        <h2>{{selected.name}}</h2>
        <dl>
          <dt>点位编码</dt><dd>{{selected.code}}</dd>
          <dt>二维码</dt><dd>{{selected.enabled?'第 '+selected.qrVersion+' 版':'已失效'}}</dd>
          <dt>辅助定位</dt><dd>{{selected.latitude!=null?selected.latitude+'，'+selected.longitude:'未标定'}}</dd>
        </dl>
        <div class="actions">
          <ElButton v-if="can('point:print')&&selected.enabled" type="primary" :icon="Printer" @click="begin('label')">查看与打印</ElButton>
          <ElButton v-if="can('point:print')&&can('point:reissue')&&selected.enabled" @click="begin('reissue')">换发新码</ElButton>
        </div>
        <div v-if="can('point:edit')" class="actions">
          <ElButton @click="begin('rename')">修改名称</ElButton>
          <ElButton @click="begin('location')">标定位置</ElButton>
          <ElButton text @click="begin(selected.enabled?'disable':'enable')">{{selected.enabled?'停用点位':'重新启用'}}</ElButton>
        </div>
        <p class="tip">补打沿用当前版本。标签遗失或泄露时请换发新码，并回收旧标签。</p>
      </template>
      <p v-else>选择点位查看位置和标签。</p>
    </section>
  </div>
  <dialog ref="dialog" aria-labelledby="catalog-action" @cancel.prevent="cancel">
    <form v-if="mode" @submit.prevent="submit">
      <h2 id="catalog-action">{{titles[mode]}}</h2>
      <p v-if="areaForm&&region">{{path(region.id)}} · {{region.code}}</p>
      <div v-else-if="selected" class="ticket">
        <p>{{path(selected.areaId)}}</p>
        <h3>{{selected.name}}</h3>
        <img v-if="image" :src="image" alt="巡检点位二维码"/>
        <b>{{selected.code}}</b> · 点位 #{{selected.id}} · {{selected.enabled?'第 '+selected.qrVersion+' 版':'已停用'}}
      </div>
      <fieldset :disabled="saving">
        <label v-if="creating">唯一编号<input required v-model.trim="code" pattern=".*\S.*" :maxlength="mode==='area'?64:80"/></label>
        <label v-if="creating||mode==='rename'||mode==='areaName'">名称<input required v-model.trim="name" pattern=".*\S.*" maxlength="100"/></label>
        <template v-if="mode==='location'">
          <p>填写 GCJ-02 坐标，仅供到场距离参考。</p>
          <label>纬度<input type="number" v-model="lat" min="-90" max="90" step="0.000001" :disabled="remove" required/></label>
          <label>经度<input type="number" v-model="lng" min="-180" max="180" step="0.000001" :disabled="remove" required/></label>
          <label><input type="checkbox" v-model="remove"/> 清除标定</label>
        </template>
        <p v-if="mode==='reissue'" class="warn">确认换发后，旧码立即失效。请同步替换现场标签。</p>
        <p v-if="mode==='enable'">原标签不会恢复，请重新打印。</p>
        <template v-if="mode==='disable'&&impact">
          <p>启用路线 {{impact.routes}} · 有效计划 {{impact.plans}} · 未完成班次 {{impact.tasks}} · 待受理 {{impact.reports}} · 未结工单 {{impact.orders}}</p>
          <p class="warn">{{blocked?'请先处理关联工作，暂不能停用。':'停用将使旧码永久失效。'}}</p>
          <p v-if="impact.drafts">另有 {{impact.drafts}} 份草稿，停用期间不能发布包含此点位的新班次。</p>
        </template>
        <label v-if="!creating&&mode!=='label'&&mode!=='location'">操作原因<input required pattern=".*\S.*" maxlength="500" v-model.trim="reason"/></label>
      </fieldset>
      <p v-if="reading" role="status">{{mode==='label'?'正在核验标签…':'正在核对停用影响…'}}</p>
      <p v-if="error" class="error" role="alert">{{error}}</p>
      <div class="actions">
        <ElButton :disabled="saving" @click="close">{{mode==='label'?'关闭':'取消'}}</ElButton>
        <ElButton v-if="error&&(mode==='label'||(mode==='disable'&&!impact))" @click="readDialog()">重试读取</ElButton>
        <ElButton v-if="mode==='label'" type="primary" :loading="reading" :disabled="!image" @click="readDialog(true)">打印标签</ElButton>
        <ElButton v-else type="primary" native-type="submit" :loading="saving" :disabled="mode==='disable'&&blocked">{{mode==='reissue'?'确认换发':mode==='disable'?'确认停用':'确认保存'}}</ElButton>
      </div>
    </form>
  </dialog>
</main>
</template>

<style scoped>
.layout{display:grid;grid-template-columns:24% minmax(0,1fr) 32%;gap:16px;align-items:start}
.panel{overflow:hidden;overflow-wrap:anywhere}
.bar{padding:18px}
.nodes{max-height:55vh;overflow:auto}
.nodes button{display:block;width:100%;border:0;text-align:left;background:white;color:inherit;font:inherit;padding:13px 16px;cursor:pointer;overflow-wrap:anywhere;transition:background .16s}
.nodes button:hover{background:#f6f8fa}
.nodes button[aria-pressed=true]{background:#edf2f6;box-shadow:inset 4px 0 #232832}
.tree .el-icon{margin-right:6px}
.directory .nodes button,.maintenance,.el-pagination{border-top:1px solid var(--line)}
.el-pagination{padding:12px 0;justify-content:center}
.badge{float:right}
.tip,.maintenance{padding:16px;color:var(--sub);font-size:13px}
.filters{display:flex;padding:0 16px 16px;gap:8px}
.filters .el-input{min-width:0;flex:1}
select,input:not([type=checkbox]){border:1px solid #ccd1d7;border-radius:9px;background:white;color:inherit;font:inherit;padding:6px}
.info{padding:20px}
.info h2{font-size:22px;margin:5px 0}
.info .tip{padding:18px 0 0}
dl{display:grid;grid-template-columns:auto 1fr;gap:12px;padding:16px 0;border-block:1px solid var(--line)}
dt{color:var(--sub)}
dd{text-align:right;margin:0}
.actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-top:12px}
.actions .el-button+.el-button{margin-left:0}
dialog{border:0;color:inherit;padding:24px;width:min(440px,94%);border-radius:20px;overflow-wrap:anywhere}
dialog::backdrop{background:#14192355}
dialog p{margin:10px 0}
dialog .actions{justify-content:flex-end;margin-top:20px}
fieldset{padding:0;border:0;min-width:0;margin:0}
label{display:block;margin-top:12px}
input:not([type=checkbox]){display:block;width:100%;margin-top:6px;padding:9px}
.ticket{text-align:center;margin:16px auto}
.ticket h3{margin:0 0 8px;font-size:20px}
.ticket img{width:220px;max-width:100%;display:block;margin:auto}
.warn{color:#9b441d}
.result{background:#e1f4e9;color:#11603a;padding:12px;border-radius:12px;margin-bottom:12px}
@media(max-width:1120px){.layout{grid-template-columns:minmax(245px,32%) 1fr}.info{grid-column:2}.tree{grid-row:span 2}.directory .nodes{max-height:34vh}}
@media(max-width:740px){.layout{display:block}.panel{margin-top:12px}.tree .nodes{max-height:185px}.info{padding:16px}}
@media(prefers-reduced-motion:reduce){.nodes button{transition:none}}
@media print{
  :global(header),.layout,.titlebar,.result,.error,form>:not(.ticket){display:none!important}
  dialog[open]{position:static;margin:0 auto;border:0;width:80mm;max-height:none;padding:0;overflow:visible}
  dialog::backdrop{background:white}
  .ticket{break-inside:avoid;color:black}
  .ticket img{width:48mm}
}
</style>
