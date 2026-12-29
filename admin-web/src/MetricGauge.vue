<script setup lang="ts">
import {computed} from 'vue'
import {CircleCheck,Timer,Tickets} from '@element-plus/icons-vue'

const props=defineProps<{numerator:number;denominator:number;metric:'completedTasks'|'onTimeTasks'|'closedOrders'}>()
const icons={completedTasks:CircleCheck,onTimeTasks:Timer,closedOrders:Tickets}
const value=computed(()=>props.denominator?Math.min(1,Math.max(0,props.numerator/props.denominator)):0)
</script>

<template>
<div class="rate-dial" aria-hidden="true">
  <svg viewBox="-54 -54 108 108" fill="none" stroke-linecap="round">
    <path v-for="i in 48" :key="i" :transform="'rotate('+(-135+270*(i-1)/47)+')'" d="M0 -48v7"
      :style="{'--i':i}" :class="{lit:i<=Math.round(value*48)}"/>
    <circle r="34" stroke="#e6ebee" stroke-width="3" pathLength="100" stroke-dasharray="75 100" transform="rotate(135)"/>
    <circle v-if="value" r="34" class="arc" stroke-width="3" pathLength="100" :stroke-dasharray="value*75+' 100'" transform="rotate(135)"/>
    <circle v-if="denominator" class="marker" cy="-34" r="4" stroke="white" stroke-width="1.6" :transform="'rotate('+(-135+270*value)+')'"/>
  </svg>
  <component :is="icons[metric]" class="symbol"/>
</div>
</template>

<style scoped>
.rate-dial{position:relative;color:var(--ink);width:clamp(96px,9.4vw,138px);aspect-ratio:1;flex:none}
svg{display:block;width:100%}
.symbol{position:absolute;width:29%;left:35.5%;top:35.5%}
path{stroke:#dfe5e9;stroke-width:2.5}
.lit,.arc{stroke:currentColor}
.lit{animation:tick-in .19s ease-out backwards;animation-delay:calc(var(--i)*5ms)}
.arc{animation:sweep .48s cubic-bezier(.23,.8,.28,1) backwards}
.marker{fill:currentColor;animation:mark-in .18s .26s backwards}
@keyframes tick-in{from{stroke:#dfe5e9}}
@keyframes sweep{from{stroke-dasharray:0 100}}
@keyframes mark-in{from{opacity:0}}
@media(max-width:800px){.rate-dial{width:76px}}
@media(max-width:540px){.rate-dial{width:68px}}
</style>
