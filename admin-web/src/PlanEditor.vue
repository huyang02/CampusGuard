<script setup lang="ts">
import {computed,onMounted,onUnmounted,ref,shallowRef,watch} from 'vue'
import {ElButton} from 'element-plus'
import {request} from './api'
import {editorKeys,all,dates,mutation,period,problem,today,weekDays,within,type Catalog,type Cycle,type FullPlan,type Inspector,type Stop} from './planning'

const props=defineProps<{catalog:Catalog;draft?:FullPlan;routeName?:string}>()
const emit=defineEmits<{created:[id:string];close:[];expired:[message:string]}>()
const draft=props.draft
const cycle=draft?.schedule
const [start,end]=cycle?dates(cycle):[today(),today()]
const areaId=ref(draft?.areaId||''),ownerId=ref(draft?.ownerId||''),shiftKey=ref(draft?.shiftKey||'')
const routeId=ref(draft?.routeId?'saved':'')
const startLocal=ref(draft?.startLocal||'08:00'),endLocal=ref(draft?.endLocal||'09:00')
const from=ref(start),to=ref(end),weekly=ref(cycle?.type==='weekly')
const weekdays=ref(cycle?.type==='weekly'?[...cycle.weekdays]:[])
const owners=shallowRef<Inspector[]>([])
const manual=ref<Stop[]>(draft&&!draft.routeId?draft.points.map(p=>({...p})):[])
const routePoints=shallowRef<Stop[]>([])
const readingOwners=ref(false),readingRoute=ref(false),saving=ref(false),error=ref('')
const ownerError=ref(''),routeError=ref('')
const reading=computed(()=>readingOwners.value||readingRoute.value)
const rowKey=editorKeys()
const dirty=ref(false)
function cancel(){return !saving.value&&(!dirty.value||confirm('放弃本次未保存的计划修改？'))}
defineExpose({cancel})
const send=mutation()
const life=new AbortController()
let ownerRead:AbortController|undefined,routeRead:AbortController|undefined
const routes=computed(()=>props.catalog.routes.filter(r=>r.areaId===areaId.value&&r.status==='active'
  &&!(r.id===draft?.routeId&&r.version===draft.routeVersion)))
const route=computed(()=>routeId.value==='saved'&&draft?.routeId
  ?{id:draft.routeId,version:draft.routeVersion}:routes.value.find(r=>r.id===routeId.value))
const points=computed(()=>route.value?routePoints.value:manual.value)
const areaNames=new Map(props.catalog.areas.map(a=>[a.id,a.name]))
const pointNames=new Map(props.catalog.points.map(p=>[p.id,p.name]))
const scope=computed(()=>within(props.catalog.areas,areaId.value))
const places=computed(()=>props.catalog.points.filter(p=>p.enabled&&scope.value.has(p.areaId)))
const standards=computed(()=>props.catalog.standards.filter(t=>t.latestVersionId&&scope.value.has(t.areaId)))
const clock=computed(()=>period({startLocal:startLocal.value,endLocal:endLocal.value}))
const label=(id:string)=>areaNames.get(id)
const fail=(e:unknown)=>{error.value=problem(e,m=>emit('expired',m))}
function add(){
  manual.value.push({pointId:'',templateVersionId:standards.value[0]?.latestVersionId||'',seq:manual.value.length+1})
}
function move(i:number,step:number){
  dirty.value=true
  const [item]=manual.value.splice(i,1)
  manual.value.splice(i+step,0,item)
}
watch(from,value=>{if(value>to.value)to.value=value})
async function loadOwners(){
  ownerRead?.abort()
  ownerRead=new AbortController()
  const {signal}=ownerRead
  ownerError.value=''
  readingOwners.value=true
  try{
    const people=await all<Inspector>('/assignees?areaId='+areaId.value,signal)
    if(signal.aborted)return
    owners.value=people
    if(!people.some(p=>p.id===ownerId.value))ownerId.value=''
  }catch(e){if(!signal.aborted)ownerError.value=problem(e,m=>emit('expired',m))}
  finally{if(!signal.aborted)readingOwners.value=false}
}
async function loadRoute(){
  routeRead?.abort()
  routeError.value=error.value=''
  routePoints.value=[]
  readingRoute.value=false
  const selected=route.value
  if(!selected){
    if(!manual.value.length)add()
    return
  }
  if(routeId.value==='saved'&&draft){
    routePoints.value=draft.points
    return
  }
  routeRead=new AbortController()
  const {signal}=routeRead
  readingRoute.value=true
  try{
    const path=await request<{points:Stop[]}>('/routes/'+selected.id+'?version='+selected.version,{signal})
    if(!signal.aborted)routePoints.value=path.points
  }catch(e){if(!signal.aborted)routeError.value=problem(e,m=>emit('expired',m))}
  finally{if(!signal.aborted)readingRoute.value=false}
}
watch(areaId,(_,previous)=>{
  if(previous!==undefined){
    routeId.value=routes.value[0]?.id||''
    ownerId.value=''
    owners.value=[]
    manual.value=[]
  }
  void loadOwners()
},{immediate:!!draft})
watch([areaId,routeId],loadRoute,{immediate:!!draft})
async function save(){
  if(saving.value||reading.value||ownerError.value||routeError.value||!ownerId.value)return
  error.value=''
  if(!shiftKey.value.trim()){error.value='请输入班次名称';return}
  if(startLocal.value===endLocal.value){error.value='起止时间不能相同';return}
  if(weekly.value&&(!weekdays.value.length||to.value<from.value)){error.value='请选择有效日期区间和执行星期';return}
  if(!points.value.length||new Set(points.value.map(p=>p.pointId)).size!==points.value.length){
    error.value='请选择至少一个点位，点位不能重复';return
  }
  const schedule:Cycle=weekly.value?{type:'weekly',from:from.value,to:to.value,weekdays:[...weekdays.value].sort()}:
    {type:'once',serviceDate:from.value}
  const stops=route.value?{routeId:route.value.id,routeVersion:route.value.version}:
    {points:points.value.map((p,i)=>({...p,seq:i+1}))}
  saving.value=true
  try{
    const target=draft?'/plans/'+draft.id+'/draft?version='+draft.version:'/plans'
    const result=await send<{id:string}>(target,{areaId:areaId.value,ownerId:ownerId.value,
      shiftKey:shiftKey.value.trim(),startLocal:startLocal.value,endLocal:endLocal.value,schedule,...stops},life.signal)
    emit('created',result.id)
  }catch(e){if(!life.signal.aborted)fail(e)}
  finally{saving.value=false}
}
onMounted(()=>{window.scrollTo(0,0)})
onUnmounted(()=>{life.abort();ownerRead?.abort();routeRead?.abort()})
</script>
<template>
<form class="panel editor" :class="{extended:points.length>2}" @input="dirty=true" @change="dirty=true" @submit.prevent="save">
  <h2>{{draft?'编辑草稿 #'+draft.id:'新建计划'}}</h2>
  <p>先保存草稿，再核对发布日期。保存时不会生成班次。</p>
  <fieldset :disabled="saving">
    <div class="plan-sections">
      <section>
        <h3>区域与人员</h3>
        <div class="fields">
          <label>计划区域<select required v-model="areaId" id="plan-area" :disabled="!!draft">
            <option disabled value="">选择管理区域</option>
            <option v-for="a in catalog.areas" :key="a.id" :value="a.id">{{a.parentId?label(a.parentId)+' / ':''}}{{a.name}}</option>
          </select></label>
          <label>巡检员<select required id="plan-owner" v-model="ownerId" :disabled="!areaId||readingOwners||!!ownerError">
            <option disabled value="">{{areaId&&!readingOwners&&!ownerError&&!owners.length?'该区域暂无巡检员':'选择执行人'}}</option>
            <option v-for="u in owners" :key="u.id" :value="u.id">{{u.name}} · #{{u.id}}</option>
          </select></label>
          <label class="full">班次名称<input required maxlength="64" id="plan-shift" v-model="shiftKey" placeholder="例如 夜间消防巡检"></label>
        </div>
        <p v-if="ownerError" class="error" role="alert">{{ownerError}} <ElButton @click="loadOwners">重试读取巡检员</ElButton></p>
        <p v-if="readingOwners">正在读取巡检员…</p>
        <h3>执行时间</h3>
        <div class="fields">
          <label :class="{full:weekly}">执行频次<select v-model="weekly" id="plan-cycle"><option :value="false">单次</option><option :value="true">每周</option></select></label>
          <label>开始日<input required type="date" id="plan-from" v-model="from" max="9999-12-31"></label>
          <label v-if="weekly">截止日<input required type="date" id="plan-to" v-model="to" :min="from" max="9999-12-31"></label>
          <label>开始时间<input required type="time" id="plan-start" v-model="startLocal"></label>
          <label>结束时间<input required type="time" id="plan-end" v-model="endLocal"></label>
        </div>
        <div v-if="weekly" class="days"><label v-for="(day,i) in weekDays" :key="day">
          <input type="checkbox" v-model="weekdays" :value="i+1">周{{day}}
        </label></div>
        <p class="time-note">北京时间　{{clock}}</p>
      </section>
      <section>
        <h3>巡检路线</h3>
        <p v-if="!areaId">选择计划区域后，可使用已有路线或逐站安排点位。</p>
        <template v-else>
          <label>路线与检查标准<select v-model="routeId" id="plan-route">
            <option value="">直接选择点位和模板</option>
            <option v-if="draft?.routeId" value="saved">保留原路线 · {{routeName}} · v{{draft.routeVersion}}</option>
            <option v-for="r in routes" :key="r.id" :value="r.id">{{r.name}} · v{{r.version}}</option>
          </select></label>
          <p v-if="routeError" class="error" role="alert">{{routeError}} <ElButton @click="loadRoute">重试读取路线</ElButton></p>
          <p v-else-if="readingRoute">正在读取路线…</p>
          <ol v-else-if="route"><li v-for="p in points" :key="p.seq">{{pointNames.get(p.pointId)||'#'+p.pointId}} · 模板版本 #{{p.templateVersionId}}</li></ol>
          <p v-else-if="!standards.length||!places.length">没有可用点位或已发布模板，请检查所选区域及下级区域。</p>
          <template v-else>
            <div v-for="(p,i) in points" :key="rowKey(p)" class="stop">
              <div class="row-tools">
                <strong>第 {{i+1}} 站</strong>
                <button type="button" :disabled="!i" @click="move(i,-1)">上移</button>
                <button type="button" :disabled="i===points.length-1" @click="move(i,1)">下移</button>
                <button type="button" @click="dirty=true;manual.splice(i,1)">移除</button>
              </div>
              <select v-model="p.pointId" required aria-label="巡检点位">
                <option value="" disabled>选择点位</option>
                <option v-if="p.pointId&&!places.some(q=>q.id===p.pointId)" :value="p.pointId" disabled>点位 #{{p.pointId}} 已不可用，请更换</option>
                <option v-for="q in places" :key="q.id" :value="q.id">{{label(q.areaId)}} · {{q.name}}（{{q.code}}）</option>
              </select>
              <select required v-model="p.templateVersionId" aria-label="检查模板">
                <option v-if="p.templateVersionId&&!standards.some(t=>t.latestVersionId===p.templateVersionId)" :value="p.templateVersionId">保留原模板版本 #{{p.templateVersionId}}</option>
                <option v-for="t in standards" :key="t.id" :value="t.latestVersionId">{{t.name}} · 版本 #{{t.latestVersionId}}</option>
              </select>
            </div>
            <ElButton class="add-row" :disabled="points.length>=100||saving" @click="dirty=true;add()">添加点位</ElButton>
          </template>
        </template>
      </section>
    </div>
  </fieldset>
  <p class="error" v-if="error" role="alert">{{error}}</p>
  <div class="actions">
    <ElButton :disabled="saving" @click="cancel()&&emit('close')">放弃编辑</ElButton>
    <ElButton type="primary" native-type="submit" :loading="saving" :disabled="reading||!!ownerError||!!routeError||!ownerId||!points.length||(!route&&!standards.length)">{{draft?'保存修改':'保存草稿'}}</ElButton>
  </div>
</form>
</template>
