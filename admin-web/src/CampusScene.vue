<script setup lang="ts">
// Coordinates are in the campus plane. Elevations stay vertical on screen.
const project=(x:number,y:number)=>'translate('+(300+.7*(x-y))+' '+(85+.35*(x+y))+')'
const trees=[[18,54],[21,85],[20,120],[19,240],[39,280],[89,353],[126,357],[162,366],
  [205,40],[207,65],[240,146],[364,64],[371,99],[362,149],[370,214],[379,267],[378,314],[278,372]]
const blocks=[
  {x:54,y:60,w:120,d:66,h:72,rows:4},
  {x:247,y:53,w:98,d:66,h:54,rows:3},
  {x:63,y:244,w:103,d:66,h:54,rows:3}
]
</script>

<template>
<svg class="campus-scene" aria-hidden="true" viewBox="0 0 600 430" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="edge"><stop stop-color="#d3e6e2"/><stop offset=".5" stop-color="#bfd7d3"/><stop offset=".5" stop-color="#91bab2"/><stop offset="1" stop-color="#d0e1dd"/></linearGradient>
    <linearGradient id="wall" x2="0" y2="1"><stop stop-color="#f9fffd"/><stop offset="1" stop-color="#d3e5e2"/></linearGradient>
    <linearGradient id="side" x2="0" y2="1"><stop stop-color="#accac5"/><stop offset="1" stop-color="#7eadab"/></linearGradient>
    <linearGradient id="crown" x2="1" y2=".45"><stop stop-color="#99d5b4"/><stop offset="1" stop-color="#298e78"/></linearGradient>
    <g id="tree">
      <ellipse cx="5" cy="1" rx="10" ry="4" fill="#37796f" opacity=".18"/>
      <path d="M0 1V-12" stroke="#487e75" stroke-width="2.5"/>
      <path d="M-8-13Q-7-31 0-31Q7-31 8-13C8-3-8-3-8-13" fill="url(#crown)"/>
    </g>
    <g id="stop">
      <ellipse rx="16" ry="8" fill="#0f7462" opacity=".16"/>
      <ellipse rx="9" ry="5" fill="#fff" stroke="#00866b" stroke-width="3"/>
    </g>
  </defs>
  <path fill="url(#edge)" d="M20 225v14q0 6 10 11l255 128q15 7 30 0l255-128q10-5 10-11v-14z"/>
  <g transform="matrix(.7 .35 -.7 .35 300 85)">
    <rect width="400" height="400" rx="19" fill="#f9fffe" stroke="#fff" stroke-width="3"/>
    <g fill="#cfe8dc">
      <rect x="12" y="12" width="177" height="144" rx="15"/>
      <rect x="230" y="12" width="158" height="144" rx="15"/>
      <rect x="12" y="198" width="177" height="190" rx="15"/>
      <rect x="230" y="198" width="158" height="190" rx="15"/>
    </g>
    <path d="M0 177H400M210 0V400" fill="none" stroke="#dfeeea" stroke-width="30"/>
    <path d="M0 177H400M210 0V400" fill="none" stroke="white" stroke-width="2" stroke-dasharray="10 9"/>
    <g fill="none" stroke="#f3faf8" stroke-width="12"><path d="M89 177V90M210 85H330M114 177V350M210 277H50M321 177V240"/></g>
    <rect x="245" y="214" width="112" height="154" rx="56" fill="#79bca9"/>
    <rect x="252" y="221" width="98" height="140" rx="49" fill="none" stroke="#dcf7eb" stroke-width="2"/>
    <rect x="264" y="235" width="74" height="110" rx="37" fill="#b6dfbe"/>
    <path d="M273 254H329V326H273ZM273 290H329" fill="none" stroke="white" stroke-width="2"/>
    <circle cx="301" cy="290" r="10" fill="none" stroke="white" stroke-width="2"/>
    <g fill="#487e72" opacity=".16">
      <rect v-for="b in blocks" :key="b.x" :x="b.x+17" :y="b.y-15" :width="b.w+13" :height="b.d+17" rx="8"/>
    </g>
    <path d="M139 177H317V123M210 177V345" fill="none" stroke="#fff" stroke-width="13" stroke-linejoin="round"/>
    <path class="patrol-path" d="M139 177H317V123M210 177V345" fill="none" stroke="#078469" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/>
  </g>
  <use v-for="t in trees" :key="t.join()" href="#tree" :transform="project(t[0],t[1])"/>
  <g v-for="b in blocks" :key="b.x" :transform="project(b.x,b.y)">
    <g :transform="'translate('+(-.7*b.d)+' '+(.35*b.d)+') matrix(.7 .35 0 1 0 0)'">
      <rect :width="b.w" :y="-b.h" :height="b.h" fill="url(#wall)"/>
      <g v-for="row in b.rows" :key="row" :transform="'translate(0 '+(-row*18+5)+')'">
        <rect x="5" :width="b.w-10" height="10" fill="#6d9e9e"/>
        <path :d="'M5 1h'+(b.w-10)" stroke="#477b7a" stroke-width="2"/>
        <path v-for="i in 7" :key="i" :d="'M'+(i*b.w/8)+' 0v10'" stroke="#edf7f6" stroke-width="3"/>
      </g>
    </g>
    <g :transform="'translate('+(.7*b.w)+' '+(.35*b.w)+') matrix(-.7 .35 0 1 0 0)'">
      <rect :width="b.d" :y="-b.h" :height="b.h" fill="url(#side)"/>
      <path v-for="i in 5" :key="i" :d="'M'+(i*11)+' -3v-'+(b.h-7)" stroke="#538685" stroke-width="5"/>
    </g>
    <g :transform="'translate(0 '+(-b.h)+') matrix(.7 .35 -.7 .35 0 0)'">
      <rect :width="b.w" :height="b.d" fill="white"/>
      <rect x="7" y="7" :width="b.w-14" :height="b.d-14" fill="#dae9e7" stroke="#c0d6d4" stroke-width="2"/>
      <rect v-for="i in 4" :key="i" :x="i*14" y="15" width="11" height="28" fill="#709b9c"/>
    </g>
  </g>
  <g :transform="project(120,135)">
    <path d="M0 0L-18-9V-106L0-97Z" fill="#fafefd"/>
    <path d="M0 0L18-9V-106L0-97Z" fill="url(#side)"/>
    <path d="M-18-106L0-115L18-106L0-97Z" fill="white"/>
    <path d="M-14-16v-47l10 5v47zM5-12v-47l9-4.5v47z" fill="#689a97"/>
    <g transform="translate(-9 -83) skewY(26.56)"><circle r="7" fill="#206559"/><path d="M0-5v5l3 1" fill="none" stroke="#fff" stroke-width="1.4"/></g>
  </g>
  <use href="#stop" :transform="project(139,177)"/>
  <use href="#stop" :transform="project(317,123)"/>
  <use href="#stop" :transform="project(210,345)"/>
  <g :transform="project(210,177)">
    <ellipse rx="23" ry="11" fill="#18a784" opacity=".2"/>
    <use href="#stop"/>
    <g class="campus-pin">
      <path d="M0-6C-4-13-20-26-20-39a20 20 0 1 1 40 0C20-26 4-13 0-6Z" fill="#00775f" stroke="white" stroke-width="3"/>
      <path d="M-8-39l6 6 10-12" stroke="white" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
    </g>
  </g>
</svg>
</template>
