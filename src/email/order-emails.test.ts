import { describe, it } from 'node:test';
import * as assert from 'node:assert/strict';
import { renderEmail } from './email-template';
import {
  DEFAULT_ORDER_EMAILS, ORDER_EMAIL_EVENTS, SAMPLE_CONTEXT, eventForOrder, fillOrderVariables, mergeTemplate, orderEmailContext, pickupPoint, resolveTemplates,
} from './order-emails';

describe('correos de pedido: eventos', () => {
  it('solo los cuatro estados del pedido disparan correo (mock_paid y borradores no)', () => {
    for (const s of ['paid', 'en_produccion', 'enviado', 'entregado']) assert.equal(eventForOrder({ status: s }), s);
    for (const s of ['mock_paid', 'pending', 'saved_draft', 'custom_pendiente', 'listo_recoger', undefined, 42]) assert.equal(eventForOrder({ status: s }), null);
  });

  it('«enviado» se divide: recogida en punto → listo_recoger; domicilio → enviado', () => {
    const pickup = { paymentSummary: { version: 1, shippingMethod: 'pickup', pickupLocation: 'Arboleda, Cali' } };
    const legacyPickup = { shippingAddress: { address: 'Recogida en punto: Ciudad Jardín, Cali', city: 'Cali' } };
    assert.equal(eventForOrder({ ...pickup, status: 'enviado' }), 'listo_recoger');
    assert.equal(eventForOrder({ ...legacyPickup, status: 'enviado' }), 'listo_recoger');
    assert.equal(pickupPoint(pickup), 'Arboleda, Cali');
    assert.equal(pickupPoint(legacyPickup), 'Ciudad Jardín, Cali');
    for (const shippingMethod of ['cali', 'national', 'unknown']) {
      assert.equal(eventForOrder({ status: 'enviado', paymentSummary: { version: 1, shippingMethod } }), 'enviado');
    }
    assert.equal(eventForOrder({ status: 'enviado', shippingAddress: { address: 'Calle 5 # 10-20', city: 'Cali' } }), 'enviado');
    // Los demás pasos no cambian por ser recogida.
    for (const s of ['paid', 'en_produccion', 'entregado']) assert.equal(eventForOrder({ ...pickup, status: s }), s);
  });

  it('por defecto todos vienen apagados y con texto', () => {
    for (const e of ORDER_EMAIL_EVENTS) {
      assert.equal(DEFAULT_ORDER_EMAILS[e].enabled, false);
      assert.ok(DEFAULT_ORDER_EMAILS[e].subject.includes('{{pedido}}'));
    }
  });
});

describe('mergeTemplate', () => {
  it('sin documento guardado usa el texto por defecto, apagado', () => {
    assert.deepEqual(mergeTemplate('enviado', undefined), DEFAULT_ORDER_EMAILS.enviado);
  });

  it('respeta lo guardado y rellena lo vacío; solo enabled === true enciende', () => {
    const t = mergeTemplate('paid', { enabled: 'yes', subject: 'Gracias', body: '  ', format: 'html' });
    assert.equal(t.enabled, false);
    assert.equal(t.subject, 'Gracias');
    assert.equal(t.body, DEFAULT_ORDER_EMAILS.paid.body);
    assert.equal(t.format, 'html');
    assert.equal(mergeTemplate('paid', { enabled: true }).enabled, true);
  });
});

describe('resolveTemplates', () => {
  it('«listo para recoger» sigue a «enviado» hasta que se guarda por su cuenta', () => {
    assert.equal(resolveTemplates(new Map()).listo_recoger.enabled, false);
    const on = resolveTemplates(new Map([['enviado', { enabled: true, subject: 'En camino' }]]));
    assert.equal(on.listo_recoger.enabled, true);
    assert.equal(on.listo_recoger.subject, DEFAULT_ORDER_EMAILS.listo_recoger.subject);
    const own = resolveTemplates(new Map([['enviado', { enabled: true }], ['listo_recoger', { enabled: false }]]));
    assert.equal(own.listo_recoger.enabled, false);
    assert.equal(own.enviado.enabled, true);
  });
});

describe('orderEmailContext', () => {
  it('prefiere el correo y nombre de envío, luego los del pedido y luego el usuario', () => {
    const ctx = orderEmailContext('abcdefgh1234', {
      shippingAddress: { email: ' Ana@Mail.com ', name: 'Ana Pérez' },
      customerEmail: 'otra@mail.com',
      product: { name: 'Álbum 20x20' },
    }, { email: 'user@mail.com' }, 'https://jiffyphotos.com/');
    assert.deepEqual(ctx, { email: 'ana@mail.com', name: 'Ana Pérez', orderCode: '#ABCDEFGH', product: 'Álbum 20x20', link: 'https://jiffyphotos.com/dashboard', pickup: 'tu punto de recogida' });
    assert.equal(orderEmailContext('x', {}, { email: 'u@m.co', name: 'U' }, 'https://a.co').email, 'u@m.co');
    assert.equal(orderEmailContext('x', {}, undefined, 'https://a.co').product, 'tu álbum');
  });

  it('una compra de varios productos se nombra por su número de productos', () => {
    const order = { product: { name: 'Álbum' }, checkoutGroup: { id: 'g', orderIds: ['x', 'y', 'z'] } };
    assert.equal(orderEmailContext('x', order, undefined, 'https://a.co').product, '3 productos');
    assert.equal(orderEmailContext('x', { ...order, checkoutGroup: { id: 'g', orderIds: ['x'] } }, undefined, 'https://a.co').product, 'Álbum');
  });
});

describe('fillOrderVariables + renderEmail', () => {
  it('texto: sustituye las variables; el pie es de pedido, sin enlace de baja', () => {
    const t = DEFAULT_ORDER_EMAILS.paid;
    const r = renderEmail({
      subject: fillOrderVariables(t.subject, SAMPLE_CONTEXT, 'subject'),
      body: fillOrderVariables(t.body, SAMPLE_CONTEXT, 'text'),
      format: 'text',
      recipientName: SAMPLE_CONTEXT.name,
    });
    assert.equal(r.subject, '¡Recibimos tu pedido #A1B2C3D4, María!');
    assert.match(r.text, /Álbum 20x20 tapa dura/);
    assert.match(r.text, /hiciste un pedido en Jiffy Photos/);
    assert.doesNotMatch(r.html, /date de baja/);
  });

  it('listo para recoger: dice el punto de recogida y no habla de envío', () => {
    const t = DEFAULT_ORDER_EMAILS.listo_recoger;
    const body = fillOrderVariables(t.body, { ...SAMPLE_CONTEXT, pickup: 'Arboleda, Cali' }, 'text');
    assert.match(body, /Punto de recogida: Arboleda, Cali/);
    assert.doesNotMatch(body, /en camino|tu dirección/);
  });

  it('HTML: escapa los valores y el enlace queda clicable', () => {
    const ctx = { ...SAMPLE_CONTEXT, product: '<b>Álbum</b>' };
    const out = fillOrderVariables('<p>{{producto}} {{ enlace }}</p>', ctx, 'html');
    assert.equal(out, '<p>&lt;b&gt;Álbum&lt;/b&gt; <a href="https://jiffyphotos.com/dashboard">https://jiffyphotos.com/dashboard</a></p>');
  });
});
