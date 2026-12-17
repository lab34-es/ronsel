import { applications, playwright } from 'ronsel';
import { pathToFileURL } from 'node:url';
/**
 * Place a pickup order and read the charged total.
 * @param {string} body.product - Coffee name.
 * @param {number} body.quantity - Number of bags.
 * @param {string} body.customer - Customer first name.
 * @returns {200} Amount charged
 * ```json
 * {"total":36}
 * ```
 */
export const checkout = applications.handler(
  [
    async (ctx, parameters) =>
      playwright.run(ctx, 'checkout.yaml', {
        body: { ...parameters.body, quantity: String(parameters.body.quantity) },
        query: { url: pathToFileURL(ctx.path + '/shop.html').href },
      }),
  ],
  'checkout',
);
