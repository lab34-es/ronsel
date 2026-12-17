---
title: Coffee checkout
---

# Coffee checkout

> **Demo setup** · The walkthrough uses a local SQLite catalog and a simulated shop. The `database` and `shop` applications are specific to the demo. The documentation and issue links use fictional `.example` addresses.

Ada orders **two bags of coffee** for pickup. Check that the shop applies the €4 bundle discount before she clicks **Place order**.

**Before you run** · Start the local shop and load product `42` into the SQLite catalog. This test places a simulated order.

[Pickup pricing policy](https://docs.forma.example/pricing/pickup) · [Local test data](https://engineering.forma.example/fixtures/coffee)

```mermaid
flowchart LR
  A[(Product catalog)] --> B[Find coffee] --> C[Place order] --> D[Verify total]
```

## 1. Find the coffee in the catalog

Look up product `42` by its stable ID. Save the current display name in `memory.productName` so checkout still works if the roaster renames the blend.

**Expected result** · One row with a nonempty `productName`. See the [catalog response schema](https://api.forma.example/catalog/products).

```step
application: database
method: findProduct
parameters:
  query:
    id: 42
memory:
  productName: "{{ body.productName }}"
```

## 2. Check the two-bag discount

Use `{{ memory.productName }}` from the lookup to fill the **Product** field. Set **Quantity** to `2` and **Customer** to `Ada`.

| Price check | Amount |
| --- | ---: |
| Two bags at €18 each | €36 |
| Pickup discount | −€4 |
| **Expected total** | **€32** |

The [pickup offer](https://docs.forma.example/offers/two-bag) applies automatically. Set `video: on` to capture the price Ada sees at checkout.

```step
application: shop
method: checkout
parameters:
  body:
    product: "{{ memory.productName }}"
    quantity: 2
    customer: "Ada"
video: on
test:
  body:
    total: 32
```

## Investigating a price mismatch

If the total is **€36**, replay the recording and check the product name and quantity. If both are correct, compare the price on **Place order** with the confirmation screenshot.

If both screens show €36, file a [checkout issue](https://issues.forma.example/new/checkout) with the recording, screenshot and [promotion rules](https://docs.forma.example/pricing/bundles).
