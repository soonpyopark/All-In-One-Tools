import { useState } from 'react';
import { Section, btnPrimaryClass, inputClass } from '@app/components/settings/ui.jsx';

/** 템플릿 화면. 공식 사용자 플러그인과 같은 React 화면이다. */
export default function MyToolPage() {
  const [text, setText] = useState('');

  return (
    <div className="h-full overflow-auto px-6 py-6">
      <div className="space-y-5">
        <section>
          <h1 className="m-0 text-xl font-semibold text-slate-900">내 도구</h1>
          <p className="mt-1 text-sm text-slate-500">이 화면을 고쳐서 플러그인을 만듭니다.</p>
        </section>
        <Section title="입력">
          <input className={inputClass} value={text} onChange={(event) => setText(event.target.value)} />
          <button type="button" className={`${btnPrimaryClass} mt-3`} onClick={() => setText(text.trim())}>
            다듬기
          </button>
        </Section>
      </div>
    </div>
  );
}
