// app/routes/app.discounts.bundle-config.tsx
import type {ActionFunctionArgs, LoaderFunctionArgs} from "react-router";
import {authenticate} from "../shopify.server";
import db from "../db.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  await authenticate.admin(request);
  return null;
};
export const action = async ({request}: ActionFunctionArgs) => {
  const {admin} = await authenticate.admin(request);
  const formData = await request.formData();

  const discountId = formData.get("discountId") as string; // GID của discount instance
  const percentageRaw = formData.get("percentage") as string;
  const bundleProductIdsJson = formData.get("bundleProductIds") as string;

  if (!discountId) {
  }

  const percentage = Number(percentageRaw);
  if (!percentage || isNaN(percentage) || percentage <= 0) {
  }

  let bundleProductIds: string[] = [];
  try {
    bundleProductIds = JSON.parse(bundleProductIdsJson || "[]");
  } catch {
  }

  if (!bundleProductIds.length) {
  }

  const config = {
    percentage,
    bundleProductIds,
  };

  const response = await admin.graphql(
    `
      mutation SetBundleDiscountConfig($ownerId: ID!, $value: String!) {
        metafieldsSet(
          metafields: [
            {
              ownerId: $ownerId
              namespace: "$app:bundle-discount"
              key: "function-configuration"
              type: "json"
              value: $value
            }
          ]
        ) {
          userErrors {
            field
            message
          }
        }
      }
    `,
    {
      variables: {
        ownerId: discountId,
        value: JSON.stringify(config),
      },
    },
  );

  const jsonResp = await response.json();
  const userErrors = jsonResp?.data?.metafieldsSet?.userErrors;
  if (userErrors?.length) {
    console.error("metafieldsSet userErrors", userErrors);
  }

};