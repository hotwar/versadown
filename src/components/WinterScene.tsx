import { createRef, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from '../i18n';
import { startWinterSnow } from '../lib/winterSnow';

const wishes = ['ui.snow.joy', 'ui.snow.luck', 'ui.snow.peace', 'ui.snow.wishes', 'ui.snow.speed', 'ui.snow.spring'] as const;

function WinterSheep({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [wish, setWish] = useState<number | null>(null);
  const next = useRef(0);
  const hop = useRef<Animation>();

  useEffect(() => {
    if (wish === null) return;
    const timer = window.setTimeout(() => setWish(null), 2400);
    return () => window.clearTimeout(timer);
  }, [wish]);

  function greet(button: HTMLButtonElement) {
    setWish(next.current);
    next.current = (next.current + 1) % wishes.length;
    hop.current?.cancel();
    if (!button.closest('[data-snow-running]')) return;
    // Only the sheep moves. The prints, ground shadow and blinking eyes keep their own timing.
    hop.current = button.querySelector('.vd-sheep-body')?.animate([
      { transform: 'none' },
      { transform: 'scale(1.025, .96)', offset: .18 },
      { transform: 'translateY(-6px)', offset: .5 },
      { transform: 'scale(1.015, .98)', offset: .82 },
      { transform: 'none' },
    ], { duration: 420, easing: 'ease-in-out' });
  }

  return <>
    <button type="button" className="vd-sheep" aria-label={t('ui.snow.sheep')}
      onClick={event => greet(event.currentTarget)}>{children}</button>
    <span className="vd-sheep-wish" role="status">{wish === null ? null : t(wishes[wish])}</span>
  </>;
}

// The four V021 vectors stay mounted across page changes and download progress updates.
export function createWinterScene() {
  const land = createRef<HTMLDivElement>();
  const side = createRef<HTMLCanvasElement>();
  const sky = createRef<HTMLCanvasElement>();

  return {
    start() {
      const shell = land.current?.closest('main');
      if (shell && land.current && side.current && sky.current) {
        return startWinterSnow(shell, land.current, side.current, sky.current);
      }
    },
    sidebar: <>
      <div ref={land} className="vd-winter vd-winter-land">
        <svg aria-hidden="true" className="vd-ranges" viewBox="0 0 170 276" preserveAspectRatio="none">
          <defs>
            <linearGradient id="wy-dawn" x2="0" y2="1">
              <stop stopColor="#c4e4f7" stopOpacity="0"/><stop offset=".24" stopColor="#f6dfd6" stopOpacity=".68"/>
              <stop offset=".46" stopColor="#fff4ec"/><stop offset=".7" stopColor="#cbe6f6"/>
            </linearGradient>
            <radialGradient id="wy-halo"><stop stopColor="#ffdfbb"/><stop offset="1" stopColor="#ffe3c4" stopOpacity="0"/></radialGradient>
            <linearGradient id="wy-sun" x2=".1" y2="1"><stop stopColor="#ff8066"/><stop offset="1" stopColor="#ffbf91"/></linearGradient>
            <linearGradient id="wy-ridge" x2=".1" y2="1"><stop stopColor="#729dbe"/><stop offset="1" stopColor="#d5ebf8"/></linearGradient>
            <linearGradient id="wy-pine" x2=".18" y2="1"><stop stopColor="#477c9d"/><stop offset="1" stopColor="#21496d"/></linearGradient>
            <linearGradient id="wy-ice" x2=".2" y2="1"><stop stopColor="#fff"/><stop offset=".48" stopColor="#f2faff"/><stop offset="1" stopColor="#accee9"/></linearGradient>
            <linearGradient id="wy-slope" x2="0" y2="1"><stop stopColor="#ffffff"/><stop offset=".6" stopColor="#dceef9"/><stop offset="1" stopColor="#edf7fd"/></linearGradient>
            <g id="wy-fir">
              <path fill="url(#wy-pine)" d="M0 0L-6 19l3-1-8 15 5-2-9 17 6-2-10 17 8-2-12 19q9 2 20-2v11h6V78q11 4 20 2L11 61l8 2L9 46l6 2-9-17 5 2-8-15 3 1Z"/>
              <g fill="url(#wy-ice)">
                <path d="M0 0C-2-1-2 8-6 13q-3 6 5 2 7 5 6-1Z"/>
                <path d="M-2 15Q-4 21-10 25q-5 7 4 5l7-4q11 8 9 1Q6 23 3 17Z"/>
                <path d="M-4 29q-3 6-10 11-6 8 4 5l6-4 3 1 3-4q4 5 10 6 6 1 1-5l-8-9-4 3Z"/>
                <path d="M-8 45Q-9 50-18 55q-5 6 4 5 7-1 11-6l3 1 2-3q4 6 12 7 9 1 2-6L9 44l-5 2-5-3-3 3Z"/>
                <path d="M-13 60q-2 6-10 12-5 8 5 5l7-5 2 2 8-9q6 8 10 5l8 5q11 5 5-4L10 59l-4 1-6-4-4 5-4-2Z"/>
              </g>
            </g>
            <path id="wy-distant" d="M0 0l-4 13 2-1-6 13 3-1-6 12h22L5 24l3 1-6-13 2 1Z"/>
            <g id="wy-grove">
              <use href="#wy-distant" x="0" y="9"/><use href="#wy-distant" x="9"/><use href="#wy-distant" x="20" y="7"/>
              <use href="#wy-distant" x="31" y="13"/><use href="#wy-distant" x="39" y="2"/>
            </g>
          </defs>
          <path fill="url(#wy-dawn)" d="M0 0H170V276H0Z"/>
          <ellipse cx="109" cy="75" rx="68" ry="62" fill="url(#wy-halo)"/>
          <circle cx="109" cy="75" r="22" fill="url(#wy-sun)"/>
          <g fill="#fff8ee" opacity=".82">
            <path d="M73 79Q90 76 109 79T147 78Q126 82 111 81Z"/>
            <path d="M136 68q11-4 24-3l-15 2 24 1q-18 2-46 1Z"/>
            <path d="M1 57q20 1 28-2t20 0l-9 1 29 2H0Z"/>
          </g>
          <path fill="#aac7dc" d="M0 81L13 69 25 73 36 68 54 84 60 81 85 93 105 88 131 72 150 64 170 72V169H0Z"/>
          <path fill="#fff3ec" d="M0 81L13 69 25 73 36 68 54 84 40 78 38 73 31 80 30 75 25 77 14 72ZM105 88L131 72 150 64 170 72 155 71 147 68 143 75 139 73 126 80 130 75Z"/>
          <path fill="url(#wy-ridge)" d="M0 86L17 80 32 91 40 88 84 113 108 100 119 101 149 79 170 88V187H0Z"/>
          <path fill="#e2f2fe" d="M0 86L17 80 32 91 40 88 84 113 62 105 49 101 53 105 39 96 29 96 18 86 19 92ZM119 101L149 79 170 88 152 86 162 95 145 89 145 85 135 95Z"/>
          <g fill="#729cbc" opacity=".75">
            <use href="#wy-grove" transform="translate(0 94)"/><use href="#wy-grove" transform="translate(38 107)"/>
            <use href="#wy-grove" transform="translate(76 110)"/><use href="#wy-grove" transform="translate(110 97)"/>
            <use href="#wy-grove" transform="translate(145 84)"/>
          </g>
          <path fill="#e0eff9" d="M0 121Q31 119 78 143Q123 126 170 114V276H0Z"/>
          <use href="#wy-fir" transform="translate(40 100) scale(.68)" opacity=".8"/>
          <use href="#wy-fir" transform="translate(128 111) scale(.62)" opacity=".75"/>
          <use href="#wy-fir" transform="translate(15 71) scale(1.21)"/>
          <use href="#wy-fir" transform="translate(159 78) scale(1.15)"/>
          <path fill="#bfd9ee" d="M0 160Q34 147 85 178Q137 160 170 165V272H0Z"/>
          <use href="#wy-fir" transform="translate(27 133) scale(.78)"/>
          <use href="#wy-fir" transform="translate(150 137) scale(.7)"/>
          <use href="#wy-fir" transform="translate(-5 106) scale(1.2)"/>
          <use href="#wy-fir" transform="translate(179 119) scale(1.25)"/>
          <path fill="#f9fdff" d="M0 180Q18 178 42 195T110 198Q148 174 170 183V253H0Z"/>
          <path fill="#c0dbed" d="M0 188Q37 200 71 202Q140 207 170 189V258H0Z"/>
          <path fill="url(#wy-slope)" d="M0 207C48 220 102 202 170 195V276H0Z"/>
        </svg>
        <WinterSheep>
          <svg aria-hidden="true" className="vd-wool" viewBox="0 0 170 148" preserveAspectRatio="xMidYMax meet">
            <defs>
              <radialGradient id="wy-fleece" cx=".36" cy=".23" r=".79">
                <stop stopColor="#fffef9"/><stop offset=".57" stopColor="#fffdf4"/><stop offset=".88" stopColor="#f1eae3"/><stop offset="1" stopColor="#c5d3e1"/>
              </radialGradient>
              <radialGradient id="wy-face" cx=".51" cy=".75" r=".76">
                <stop stopColor="#fff3db"/><stop offset=".65" stopColor="#ffe4c4"/><stop offset="1" stopColor="#edb080"/>
              </radialGradient>
              <linearGradient id="wy-silk" x2=".35" y2=".98">
                <stop stopColor="#fe7152"/><stop offset=".45" stopColor="#ed3d2c"/><stop offset="1" stopColor="#b71b2b"/>
              </linearGradient>
              <linearGradient id="wy-horn" x2=".3" y2="1">
                <stop stopColor="#ffe5ae"/><stop offset=".45" stopColor="#d49654"/><stop offset=".78" stopColor="#b8703f"/><stop offset="1" stopColor="#915132"/>
              </linearGradient>
              <radialGradient id="wy-bell" cx=".3" cy=".35" r=".7"><stop stopColor="#fff8bb"/><stop offset=".5" stopColor="#ffd46a"/><stop offset=".87" stopColor="#d78925"/><stop offset="1" stopColor="#bf6420"/></radialGradient>
              <radialGradient id="wy-shade"><stop stopColor="#51789a" stopOpacity=".54"/><stop offset="1" stopColor="#82b0d1" stopOpacity="0"/></radialGradient>
              <g id="wy-ear">
                <path fill="url(#wy-fleece)" d="M58 49C54 48 30 51 26 60Q25 66 37 68Q48 69 58 56Z"/>
                <path fill="#f1aa91" d="M49 55Q39 54 30 62Q38 68 49 59Z"/>
              </g>
              <g id="wy-curl">
                <path fill="url(#wy-horn)" stroke="#ad6c43" strokeWidth=".7" d="M59 26C47 18 32 24 32 38C32 54 52 58 55 44C57 34 43 32 43 41Q44 44 46 42C46 46 39 45 40 38Q42 30 53 37Z"/>
                <path fill="none" stroke="#ffd990" strokeWidth="1.6" strokeLinecap="round" d="M38 29Q45 22 54 26M34 35L34 37M44 49Q50 50 52 44"/>
                <path fill="none" stroke="#8c5034" strokeWidth="1.05" opacity=".62" d="M43 25L45 31M36 30L41 34M33 39L38 39M36 47L40 44M43 51L43 46M50 49L48 45"/>
              </g>
              <linearGradient id="wy-track-ice" x2=".25" y2="1">
                <stop stopColor="#5787aa"/><stop offset=".6" stopColor="#83afd2"/><stop offset="1" stopColor="#a2c6de"/>
              </linearGradient>
              {/* Each impression has two adjacent, blunt lobes separated by unbroken snow. */}
              <g id="wy-hoof">
                <path id="wy-toe" d="M-.85-3.9C-.9-5.6-2.7-5.8-3.9-3.5C-5.2-1-5.4 2.5-4.5 4.2C-3.8 5.7-1.25 5.4-1.1 3.6Z"/>
                <use href="#wy-toe" transform="scale(-1 1)"/>
              </g>
              <g id="wy-track">
                <use href="#wy-hoof" fill="#fff" transform="translate(.95 .1)" opacity=".93"/>
                <use href="#wy-hoof" fill="url(#wy-track-ice)"/>
              </g>
              <g id="wy-feet">
                <path fill="#624134" d="M63 105Q60 120 68.6 119.5L69.6 115.7 70.8 119.4Q76 119 76 115V105Z"/>
                <path fill="url(#wy-fleece)" d="M61 96Q55 106 61 110Q62 115 68 113Q76 117 78 110V99Z"/>
              </g>
            </defs>
            <ellipse cx="86" cy="119" rx="60" ry="11" fill="url(#wy-shade)"/>
            <g transform="translate(0 110) scale(1 .74)">
              <use href="#wy-track" transform="translate(8 1) rotate(91) scale(.82)" opacity=".66"/>
              <use href="#wy-track" transform="translate(20 12) rotate(95) scale(.89)" opacity=".78"/>
              <use href="#wy-track" transform="translate(35 4) rotate(100) scale(.93)" opacity=".84"/>
              <use href="#wy-track" transform="translate(48 16) rotate(104)" opacity=".92"/>
            </g>
            <g className="vd-sheep-body">
              <use href="#wy-feet"/><use href="#wy-feet" transform="translate(169 0) scale(-1 1)"/>
              <path fill="url(#wy-fleece)" stroke="#c2d3e2" strokeWidth=".7" d="M61 73Q49 76 52 85Q44 91 51 98Q50 105 60 105Q63 111 73 108Q82 115 91 109Q102 113 108 105Q120 106 118 97Q124 92 118 83Q117 73 104 71Z"/>
              <g className="vd-winter-scarf">
                <path fill="#991a26" d="M104 77Q119 72 131 85L124 89 126 94Q119 95 103 86Z"/>
                <path fill="url(#wy-silk)" d="M102 77C116 74 120 65 131 68Q140 71 149 64L146 72 151 75Q141 84 129 80C122 78 119 88 102 86Z"/>
                <path fill="#ffd58b" d="M139 68L142 79 139 80 136 69ZM134 69L137 80H135L132 69Z"/>
                <path fill="none" stroke="#ff9885" strokeWidth="1.2" d="M119 73Q126 67 134 70"/>
              </g>
              <path fill="url(#wy-silk)" d="M58 69Q47 73 57 84Q83 96 112 83Q119 74 110 69Z"/>
              <path fill="none" stroke="#ff8160" strokeWidth="1.2" d="M57 80Q82 91 112 79"/>
              <path fill="url(#wy-silk)" d="M100 81Q97 92 100 103L112 99Q110 88 107 80Z"/>
              <path fill="#ffd583" d="M99 96L111 93 111 95 99 98Z"/>
              <g transform="translate(84 92)">
                <circle r="6.7" cy="1" fill="#9e5732" opacity=".36"/><circle r="6.5" fill="url(#wy-bell)"/>
                <path fill="#a45d20" d="M-3.6-2.8L0-.8 3.6-2.8v1.7L0 1-3.6-1.1Zm0 3L0 2.2 3.6.2v1.7L0 4-3.6 1.9Z"/>
              </g>
              <g transform="rotate(-6 83 62)">
                <use href="#wy-ear"/><use href="#wy-ear" transform="translate(166 0) scale(-1 1)"/>
                <path fill="url(#wy-fleece)" stroke="#d4d5d4" strokeWidth=".6" d="M48 49C37 43 44 27 56 28Q53 17 69 17C73 7 89 6 94 15Q108 12 112 23Q126 24 123 39Q133 46 122 57Q126 69 114 70Q109 82 97 78Q85 86 76 80Q62 84 57 74C43 76 40 60 47 57Z"/>
                <use href="#wy-curl"/><use href="#wy-curl" transform="translate(166 0) scale(-1 1)"/>
                <path fill="url(#wy-face)" d="M56 53C55 32 111 29 110 54C119 70 98 77 83 77C70 77 47 72 56 53Z"/>
                <path fill="#e69577" opacity=".42" d="M57 53Q66 53 70 45Q81 53 91 44Q103 48 110 51L108 36 58 36Z"/>
                <path fill="url(#wy-fleece)" d="M51 38Q46 26 61 26Q61 17 73 19Q82 5 94 17Q107 15 109 27Q122 31 113 43Q106 49 99 41Q93 49 85 43Q76 52 69 44C59 55 49 48 51 38Z"/>
                <path fill="none" stroke="#e4dbcd" strokeWidth="1.1" strokeLinecap="round" d="M73 29c-3-6 9-9 9-2s-7 6-5 2M97 22q6 1 6 6M58 35q0-4 5-5"/>
                <g fill="#f48e80" opacity=".72"><ellipse cx="63" cy="64" rx="6.5" ry="3.6"/><ellipse cx="103" cy="64" rx="6.5" ry="3.6"/></g>
                <g className="vd-winter-eyes">
                  <g fill="#342933"><ellipse cx="68" cy="57" rx="3.3" ry="4.6"/><ellipse cx="98" cy="57" rx="3.3" ry="4.6"/></g>
                  <g fill="white"><circle cx="67" cy="55.5" r="1.2"/><circle cx="97" cy="55.5" r="1.2"/></g>
                </g>
                <path fill="#824836" d="M80 61Q83 59 86 61Q86 63 83 64Q80 63 80 61Z"/>
                <path d="M83 63V65M78 65Q80 68 83 65Q86 68 88 65" fill="none" stroke="#804232" strokeWidth="1.35" strokeLinecap="round"/>
              </g>
            </g>
            <path fill="#f7fcff" opacity=".77" d="M55 121Q65 117 79 120L69 121ZM88 119Q102 116 115 120Z"/>
          </svg>
        </WinterSheep>
      </div>
      <canvas ref={side} className="vd-winter vd-flurries vd-side-flurries" aria-hidden="true"></canvas>
    </>,
    sky: (
      <div className="vd-winter vd-winter-sky" aria-hidden="true">
        <svg className="vd-summits" viewBox="0 0 790 104" preserveAspectRatio="none">
          <defs>
            <linearGradient id="wy-peaks" x2="0" y2="1">
              <stop stopColor="#8bbcd4"/><stop offset=".76" stopColor="#e2f1fb"/><stop offset="1" stopColor="#f9fcff"/>
            </linearGradient>
            <linearGradient id="wy-mist" x2="0" y2="1"><stop stopColor="#f9fcff" stopOpacity="0"/><stop offset=".83" stopColor="#f9fcff"/></linearGradient>
          </defs>
          <path fill="url(#wy-peaks)" opacity=".57" d="M0 55L38 49 68 57 112 39 159 55 178 48 217 59 249 50 277 52 325 24 339 28 348 23 399 49 418 45 437 47 499 23 531 36 562 32 599 47 611 42 661 55 695 41 714 47 736 40 790 59V104H0Z"/>
          <path fill="#f6fcff" opacity=".9" d="M68 57L112 39 159 55 122 47 130 52 112 44 103 50 102 46ZM265 59L325 24 339 28 348 23 399 49 367 39 349 27 363 43 346 35 337 37 343 29 329 32 324 28 313 44 311 39 288 52 300 41ZM439 47L499 23 531 36 506 31 501 27 487 37 487 33 470 41 475 36ZM661 55L695 41 714 47 736 40 790 59 738 44 722 51 695 45Z"/>
          <path fill="url(#wy-peaks)" opacity=".63" d="M0 51L35 57 45 52 105 72 145 64 184 72 230 58 267 67 317 44 340 48 382 38 416 57 446 58 500 47 566 68 620 54 717 67 752 51 790 46V104H0Z"/>
          <path fill="#ffffff" opacity=".55" d="M287 57L317 44 340 48 382 38 416 57 389 47 391 51 382 43 357 49 361 46 341 52 317 47Z"/>
          <path fill="url(#wy-mist)" d="M0 24H790V104H0Z"/>
          <path fill="#fafdff" opacity=".5" d="M0 33Q34 25 78 28T151 24Q90 36 0 33M145 41Q218 32 293 38Q262 37 221 41Z"/>
        </svg>
        <svg className="vd-blossoms" viewBox="0 0 270 93">
          <defs>
            <linearGradient id="wy-wood" x2="0" y2="1"><stop stopColor="#67444a"/><stop offset="1" stopColor="#975652"/></linearGradient>
            <radialGradient id="wy-red" cx=".47" cy=".37" r=".64">
              <stop stopColor="#ff9253"/><stop offset=".49" stopColor="#f85431"/><stop offset=".83" stopColor="#d22627"/><stop offset="1" stopColor="#ad1b28"/>
            </radialGradient>
            <linearGradient id="wy-gold" x2="1" y2=".1"><stop stopColor="#b37030"/><stop offset=".43" stopColor="#ffdf8a"/><stop offset="1" stopColor="#cb802e"/></linearGradient>
            <g id="wy-petal">
              <path fill="currentColor" d="M0-2C-7-9 7-11 3-2C11-7 11 5 3 2C9 9-3 11 0 3C-6 11-11 1-3 1C-12 2-7-9 0-2Z"/>
              <circle fill="#ff9082" r="2.8"/><circle fill="#fff0b6" r="1.25"/>
              <path fill="none" stroke="#ffe8a0" strokeWidth=".7" strokeLinecap="round" d="M0 0l-3-2M0 0l1-3M0 0l3 0M0 0v3"/>
            </g>
            <g id="wy-lamp">
              <path fill="none" stroke="#a32a28" strokeWidth="1" d="M0-22V36"/>
              <path fill="url(#wy-red)" d="M-1 34Q-3 37-2 46L0 45 2 46Q3 39 1 34Z"/>
              <circle cy="32" r="1.7" fill="#d5372c"/>
              <path fill="url(#wy-gold)" d="M-2 34H2V36H-2ZM-7 0H7V4H-7ZM-7 24H7V28H-7Z"/>
              <path fill="url(#wy-red)" d="M0 2C-12 2-17 6-17 14S-12 26 0 26S17 22 17 14S12 2 0 2Z"/>
              <g fill="none" stroke="#ffbe6b" strokeWidth=".8" opacity=".82">
                <ellipse cy="14" rx="10.7" ry="11.6"/><ellipse cy="14" rx="4" ry="11.8"/>
                <path d="M-14 7Q0 3 14 7M-14 21Q0 25 14 21"/>
              </g>
              <path fill="#fff" d="M-14 6Q-13 1-8 2Q-7-2-2 0Q2-2 6 1Q12 1 13 5Q10 4 7 5Q1 2-2 4Q-7 3-9 5Z"/>
            </g>
          </defs>
          <path fill="url(#wy-wood)" d="M239-8L206 6 192 6 159 19 142 18 111 29 99 27 72 35 54 35 26 44 53 33 70 32 100 24 111 25 143 13 158 14 191 0 212-6Z"/>
          <g fill="none" stroke="#744747" strokeLinecap="round" strokeLinejoin="round">
            <path strokeWidth="2" d="M145 16L118 11 100 15 79 11M165 15L191 17 207 23 231 22M102 25L83 18 69 20M60 35L44 31 34 25"/>
            <path strokeWidth="1.1" d="M69 32L57 24 53 14M50 36L36 39 23 38M108 14L96 6 88 5M178 17L196 28 216 32M200 21L217 14 234 14M207 23L217 29M121 24L133 24 138 31"/>
          </g>
          <g fill="#fcfeff">
            <path d="M156 14Q165 6 170 8Q177 3 183 3L192-1H215L192 3 173 11Z"/>
            <path d="M90 27Q94 21 108 23Q112 19 122 19Q130 13 143 13L155 15Q145 15 132 19L113 26 102 25Z"/>
            <path d="M37 39Q47 30 59 31Q66 28 78 31L67 34 54 34Z"/>
            <path d="M182 16Q190 12 198 18L204 21 191 18Z"/>
          </g>
          <g color="#de3440">
            <use href="#wy-petal" transform="translate(112 23) rotate(-19) scale(.85)"/>
            <use href="#wy-petal" transform="translate(51 32) scale(.8)"/>
            <use href="#wy-petal" transform="translate(96 8) rotate(16) scale(.55)"/>
            <use href="#wy-petal" transform="translate(175 12) rotate(-18) scale(.87)"/>
            <use href="#wy-petal" transform="translate(209 21) scale(.75)"/>
          </g>
          <g color="#fa7067">
            <use href="#wy-petal" transform="translate(69 20) scale(.58)"/>
            <use href="#wy-petal" transform="translate(33 39) scale(.6)"/>
            <use href="#wy-petal" transform="translate(121 15) scale(.6)"/>
            <use href="#wy-petal" transform="translate(195 27) scale(.6)"/>
            <use href="#wy-petal" transform="translate(219 14) scale(.48)"/>
          </g>
          <path fill="#d34545" d="M22 39q-5-5-5-1t5 1M35 25q-3-6-5-3t5 3M77 11q-4-5-5-2t5 2M52 14q-2-7-4-4t4 4M201 28q-2 6 1 6t-1-6M232 22q6-4 6-1t-6 1M38 56q-5-1-5 3t5-3M136 39q-1 5 2 5t-2-5M5 66q-7 0-4 3t4-3"/>
          <g className="vd-lamp vd-lamp-near"><use href="#wy-lamp" transform="translate(89 44) scale(.88)"/></g>
          <g className="vd-lamp vd-lamp-far"><use href="#wy-lamp" transform="translate(153 28) scale(.61)"/></g>
        </svg>
        <canvas ref={sky} className="vd-flurries vd-sky-flurries"></canvas>
      </div>
    ),
  };
}
