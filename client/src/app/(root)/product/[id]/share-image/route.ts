import { getServerProduct, resolveShareImage } from '@/lib/product-share';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const color = new URL(request.url).searchParams.get('color') || undefined;
  const product = await getServerProduct(id);
  const imageUrl = product ? resolveShareImage(product, color) : null;

  if (!imageUrl) {
    return new Response(null, { status: 404 });
  }

  try {
    const upstream = await fetch(imageUrl, {
      redirect: 'follow',
      signal: AbortSignal.timeout(8000),
      headers: { Accept: 'image/jpeg,image/png,image/*;q=0.8' },
    });
    if (!upstream.ok) {
      return new Response(null, { status: 404 });
    }

    const bytes = await upstream.arrayBuffer();
    const type = upstream.headers.get('content-type') || '';
    const contentType = type.startsWith('image/') ? type.split(';')[0] : 'image/jpeg';

    return new Response(bytes, {
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=86400',
      },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}
