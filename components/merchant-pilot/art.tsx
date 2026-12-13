import Svg, { Circle, Ellipse, G, Path, Rect } from 'react-native-svg';
import { brand } from '@/theme/merchant';

const { deep, sky, blue, white } = brand;
export function Mark() {
  return (
    <Svg width={35} height={35} viewBox="0 0 40 40">
      <Rect width={40} height={40} rx={13} fill={deep} />
      <Path
        d="M9 29V17Q9 10 16 10H30L24 16H18Q15 16 15 19V23L9 29ZM17 29V22Q17 18 21 18H30L24 24H23L17 30Z"
        fill={white}
      />
    </Svg>
  );
}

// Original receipt illustration. The printed shapes are decorative, never payment data.
export function ReceiptArt({ height = 150 }: { height?: number }) {
  return (
    <Svg accessible={false} width="100%" height={height} viewBox="0 0 330 165">
      <Ellipse cx={164} cy={146} rx={111} ry={9} fill={blue} opacity={0.12} />
      <G stroke={deep} strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round">
        <G transform="rotate(-14 132 86)">
          <Rect x={77} y={35} width={119} height={95} rx={16} fill={deep} />
          <Rect x={72} y={31} width={119} height={94} rx={16} fill={sky} />
          <Path d="M73 56H190V72H73Z" fill={deep} />
          <Path d="M89 106H107M116 106H125" strokeWidth={4} />
        </G>
        <G transform="rotate(10 177 78)">
          <Path
            d="M136 13H211Q224 13 224 26V139L214 132L204 139L194 132L184 139L174 132L164 139L154 132L144 139L134 132L124 139V26Q124 13 136 13Z"
            fill={white}
          />
          <Path d="M141 31H183M195 31H206" strokeWidth={5} />
          <Path d="M141 44H206" strokeDasharray="3 6" />
          <Path d="M146 58H164V76H146ZM176 58H194V76H176ZM146 88H164V106H146Z" strokeWidth={5} />
          <Path
            d="M154 67H156M184 67H186M154 97H156M176 87H182V96H194V105M176 104H178M195 87H196"
            strokeWidth={5}
          />
        </G>
        <Circle cx={228} cy={112} r={33} fill={deep} />
        <Circle cx={225} cy={108} r={33} fill={sky} />
        <Path d="M210 109L221 119L240 97" stroke={white} strokeWidth={7} />
        <Path
          d="M48 60Q48 44 34 44Q48 44 48 29Q48 44 63 44Q48 44 48 60ZM276 78Q276 67 266 67Q276 67 276 56Q276 67 287 67Q276 67 276 78Z"
          fill={sky}
        />
        <Path d="M254 42L264 30M263 48L277 44M51 111L39 116M55 120L49 130" stroke={blue} strokeWidth={3} />
      </G>
    </Svg>
  );
}
