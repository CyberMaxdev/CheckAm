import React from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';

interface ScanVolumeChartProps {
  data: Array<{ region: string; genuine: number; suspicious: number; fake: number }>;
}

export const ScanVolumeChart: React.FC<ScanVolumeChartProps> = ({ data }) => (
  <ResponsiveContainer width="100%" height="100%">
    <BarChart data={data}>
      <CartesianGrid strokeDasharray="3 3" stroke="#DCE3E0" />
      <XAxis dataKey="region" tick={{ fontSize: 11, fill: '#64748B' }} />
      <YAxis tick={{ fontSize: 11, fill: '#64748B' }} allowDecimals={false} />
      <Tooltip />
      <Bar dataKey="genuine" stackId="a" fill="#15803D" name="Genuine" />
      <Bar dataKey="suspicious" stackId="a" fill="#D97706" name="Suspicious" />
      <Bar dataKey="fake" stackId="a" fill="#DC2626" radius={[4, 4, 0, 0]} name="Fake / Recalled" />
    </BarChart>
  </ResponsiveContainer>
);
