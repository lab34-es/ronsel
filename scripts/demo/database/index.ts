import { applications } from 'ronsel';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
/**
 * Look up a product in the coffee catalog.
 * @param {number} query.id - Product ID.
 * @returns {200} Matching product
 * ```json
 * {"productName": "Sierra Blend"}
 * ```
 */
export const findProduct = applications.handler(
  [
    async (ctx, parameters) => {
      const db = new DatabaseSync(join(ctx.path, 'catalog.sqlite'), { readOnly: true });
      try {
        const row = db
          .prepare('SELECT name AS productName FROM products WHERE id = ?')
          .get(parameters.query.id);
        if (!row) throw Error('No matching product');
        return [{}, 200, row, {}];
      } finally {
        db.close();
      }
    },
  ],
  'findProduct',
);
