import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { ArrowUpRight, Eye, EyeOff } from 'lucide-react-native';
import Svg, { Path } from 'react-native-svg';
import { balanceColors, brand, font } from '@/theme/merchant';
import { Copy, between, centered, row } from './kit';
import { dayLabel } from './summary';
import { money } from './money';
import type { Summary } from './api';


export function Balance({
  summary,
  hidden,
  toggle,
  open,
}: {
  summary: Summary;
  hidden: boolean;
  toggle: () => void;
  open: () => void;
}) {
  const [selection, select] = useState<number | null>(null);
  const { days, paidAmount, paidCount } = summary;
  const peak = Math.max(...days.map((day) => Number(day.amount)));
  const current = selection === null ? undefined : days[selection];
  const detailed = days.length === 7;
  const EyeIcon = hidden ? EyeOff : Eye;
  return (
    <View
      style={{
        backgroundColor: brand.deep,
        borderRadius: 26,
        paddingHorizontal: 20,
        paddingBottom: 19,
        paddingTop: 12,
        overflow: 'hidden',
      }}
    >
      <View pointerEvents="none" style={{ position: 'absolute', top: 0, right: 0 }}>
        <Svg width={152} height={124} viewBox="0 0 152 124">
          {Array.from({ length: 14 }, (_, i) => (
            <Path
              key={i}
              d={'M ' + (8 + i * 6) + ' -10 C 60 67, 115 ' + (17 + i * 4) + ', 164 ' + (112 - i * 7)}
              fill="none"
              stroke={brand.white}
              strokeOpacity={0.18}
              strokeWidth="1"
            />
          ))}
        </Svg>
      </View>
      <View style={between}>
        <Copy style={{ color: balanceColors.label, fontFamily: font.bold }}>Total cobrado</Copy>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={hidden ? 'Mostrar montos' : 'Ocultar montos'}
          onPress={toggle}
          style={{ ...centered, width: 44, height: 44, borderRadius: 22, backgroundColor: balanceColors.overlay }}
        >
          <EyeIcon size={21} color={brand.white} />
        </Pressable>
      </View>
      <Copy
        kind="amount"
        numberOfLines={1}
        adjustsFontSizeToFit
        style={{ color: brand.white, fontSize: paidAmount.length > 10 ? 30 : 40, lineHeight: 50 }}
      >
        {hidden ? '••••••' : money(paidAmount)}
      </Copy>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Ver cobros pagados"
        onPress={open}
        style={{ ...row, gap: 5, minHeight: 36, alignSelf: 'flex-start' }}
      >
        <Copy kind="caption" style={{ color: brand.white, fontFamily: font.bold }}>
          {paidCount === 1 ? '1 cobro pagado' : paidCount + ' cobros pagados'}
        </Copy>
        <ArrowUpRight color={brand.white} size={16} />
      </Pressable>
      {!hidden &&
        (days.length === 1 ? (
          <View
            style={{ ...between, marginTop: 8, borderTopWidth: 1, borderColor: balanceColors.divider, paddingTop: 14 }}
          >
            <Copy kind="caption" style={{ color: balanceColors.label }}>
              Promedio por cobro pagado
            </Copy>
            <Copy kind="button" style={{ color: brand.white, flexShrink: 1 }}>
              {paidCount ? money(Number(paidAmount) / paidCount) : '—'}
            </Copy>
          </View>
        ) : (
          <View style={{ marginTop: 10 }}>
            <View style={{ flexDirection: 'row' }}>
              {days.map((day, i) => {
                const value = Number(day.amount);
                const height = value ? Math.max(6, Math.round((value * 55) / peak)) : 3;
                const label = dayLabel(day.date, true);
                return (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: selection === i }}
                    key={day.date}
                    accessibilityLabel={dayLabel(day.date) + ', ' + money(day.amount)}
                    onPress={() => select(i === selection ? null : i)}
                    style={{
                      flex: 1,
                      alignItems: 'center',
                      justifyContent: 'flex-end',
                      height: detailed ? 86 : 60,
                      gap: 7,
                    }}
                  >
                    <View
                      style={{
                        height: 55,
                        justifyContent: 'flex-end',
                        backgroundColor: balanceColors.overlay,
                        width: detailed ? '54%' : '68%',
                        borderRadius: 7,
                      }}
                    >
                      <View
                        style={{
                          height,
                          borderRadius: 7,
                          backgroundColor: selection === i ? brand.white : value ? brand.highlight : balanceColors.empty,
                          opacity: current && selection !== i ? 0.55 : 1,
                        }}
                      />
                    </View>
                    {detailed && (
                      <Copy kind="caption" style={{ color: balanceColors.label, fontSize: 12 }}>
                        {label.slice(0, 3)}
                      </Copy>
                    )}
                  </Pressable>
                );
              })}
            </View>
            {(!detailed || current) && (
              <View style={{ ...between, marginTop: 8 }}>
                <Copy kind="caption" style={{ color: balanceColors.label }}>
                  {dayLabel(current?.date ?? days[0].date)}
                </Copy>
                <Copy kind="caption" style={{ color: current ? brand.white : balanceColors.label }}>
                  {current
                    ? money(current.amount) +
                      ' · ' +
                      current.count +
                      (current.count === 1 ? ' pago' : ' pagos')
                    : 'Hoy'}
                </Copy>
              </View>
            )}
          </View>
        ))}
    </View>
  );
}
