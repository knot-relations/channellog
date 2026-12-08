import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import { isLang, LANG_COOKIE } from '@/lib/lang';

// 画面の言語を切り替える（画面の下の「English / 日本語」）。選んだ言語をクッキーに入れて、元の画面へ戻す。
// 戻り先はこのアプリの中のパスだけ（外のサイトへは飛ばさない）

export async function GET(req: NextRequest) {
  const to = req.nextUrl.searchParams.get('to');
  const back = req.nextUrl.searchParams.get('back') ?? '/';
  const safeBack = back.startsWith('/') && !back.startsWith('//') && !back.startsWith('/\\') ? back : '/';
  if (isLang(to)) {
    (await cookies()).set(LANG_COOKIE, to, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 365 * 24 * 60 * 60,
    });
  }
  return NextResponse.redirect(new URL(safeBack, req.nextUrl.origin), 303);
}
