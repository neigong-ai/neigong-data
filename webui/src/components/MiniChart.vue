<template>
  <div class="ng-chart-wrap">
    <div class="ng-chart-head">
      <span class="ng-chart-title">{{ spec.title || '数据可视化' }}</span>
      <div class="ng-chart-tools">
        <div class="ng-segmented">
          <button class="ng-segmented-btn" :class="{ active: chartType === 'bar' }" @click="chartType = 'bar'">柱状图</button>
          <button class="ng-segmented-btn" :class="{ active: chartType === 'line' }" @click="chartType = 'line'">折线图</button>
          <button class="ng-segmented-btn" :class="{ active: chartType === 'pie' }" @click="chartType = 'pie'">饼图</button>
        </div>
        <button class="ng-ghost-btn ng-ghost-btn--bordered" title="导出高清图表 PNG" @click="exportPng">导出 PNG</button>
      </div>
    </div>
    <div ref="chartEl" class="ng-chart-canvas"></div>
  </div>
</template>

<script setup>
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import * as echarts from 'echarts';

const props = defineProps({
  spec: { type: Object, required: true },
});

const chartEl = ref(null);
const chartType = ref(props.spec?.type === 'line' ? 'line' : 'bar');
let instance = null;

// Monochrome Studio + restrained slate/blue/emerald/amber accents
const PALETTE = ['#18181b', '#2563eb', '#10b981', '#71717a', '#f59e0b', '#6366f1'];

function render() {
  if (!chartEl.value || !props.spec) return;
  if (!instance) instance = echarts.init(chartEl.value);
  const xField = props.spec.xField;
  const yFields = props.spec.yFields || [];
  const data = props.spec.data || [];

  if (chartType.value === 'pie') {
    const primaryY = yFields[0];
    instance.setOption({
      color: PALETTE,
      tooltip: {
        trigger: 'item',
        backgroundColor: '#09090b',
        borderWidth: 0,
        textStyle: { color: '#fafafa', fontSize: 12 },
        formatter: '{b}: {c} ({d}%)',
      },
      legend: { bottom: 0, icon: 'circle', itemWidth: 8, itemHeight: 8, textStyle: { color: '#71717a', fontSize: 12 } },
      series: [{
        name: primaryY || '分布',
        type: 'pie',
        radius: ['42%', '70%'],
        center: ['50%', '46%'],
        itemStyle: { borderRadius: 6, borderColor: '#ffffff', borderWidth: 2 },
        label: { color: '#3f3f46', fontSize: 12 },
        data: data.map((d) => ({ name: String(d[xField] ?? ''), value: Math.abs(Number(d[primaryY] ?? 0)) })),
      }],
    }, true);
    return;
  }

  instance.setOption({
    color: PALETTE,
    tooltip: {
      trigger: 'axis',
      backgroundColor: '#09090b',
      borderWidth: 0,
      textStyle: { color: '#fafafa', fontSize: 12 },
    },
    legend: { bottom: 0, icon: 'circle', itemWidth: 8, itemHeight: 8, textStyle: { color: '#71717a', fontSize: 12 } },
    grid: { top: 24, left: 16, right: 20, bottom: 38, containLabel: true },
    xAxis: {
      type: 'category',
      data: data.map((d) => d[xField]),
      axisLine: { lineStyle: { color: '#e4e4e7' } },
      axisTick: { show: false },
      axisLabel: { color: '#52525b', fontSize: 12 },
    },
    yAxis: {
      type: 'value',
      splitLine: { lineStyle: { color: '#f4f4f5', type: 'dashed' } },
      axisLabel: { color: '#71717a', fontSize: 11.5 },
    },
    series: yFields.map((yf) => ({
      name: yf,
      type: chartType.value,
      smooth: chartType.value === 'line',
      symbolSize: 6,
      lineStyle: chartType.value === 'line' ? { width: 2.2 } : undefined,
      areaStyle: chartType.value === 'line' ? { opacity: 0.08 } : undefined,
      barMaxWidth: 32,
      itemStyle: chartType.value === 'bar' ? { borderRadius: [5, 5, 0, 0] } : undefined,
      data: data.map((d) => Number(d[yf] ?? 0)),
    })),
  }, true);
}

function exportPng() {
  if (!instance) return;
  const dataUrl = instance.getDataURL({ type: 'png', pixelRatio: 2, backgroundColor: '#ffffff' });
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = `${props.spec?.title || 'neigong-chart'}.png`;
  a.click();
}

const onResize = () => instance && instance.resize();

onMounted(() => {
  render();
  window.addEventListener('resize', onResize);
});

watch([() => props.spec, chartType], render, { deep: true });

onBeforeUnmount(() => {
  window.removeEventListener('resize', onResize);
  if (instance) instance.dispose();
});
</script>

<style scoped>
.ng-chart-wrap {
  padding: 16px 18px 14px;
}
.ng-chart-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 10px;
}
.ng-chart-tools {
  display: flex;
  align-items: center;
  gap: 8px;
}
.ng-chart-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--ng-ink);
}
.ng-chart-canvas {
  width: 100%;
  height: 268px;
}
</style>
