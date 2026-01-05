// app/routes/app.label-settings.tsx
/* eslint-disable @typescript-eslint/no-explicit-any */
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import {
  useLoaderData,
  useActionData,
  useNavigation,
  useSubmit,
} from "react-router";
import {useState, useEffect} from "react";
import {boundary} from "@shopify/shopify-app-react-router/server";
import {useAppBridge} from "@shopify/app-bridge-react";
import {authenticate} from "../shopify.server";

type BundleIconOption = "box" | "tag" | "offer" | "gift" | "bag" | "none";

type BundleLabelSettings = {
  labelText: string;
  icon: BundleIconOption;
  bgColor: string;
  textColor: string;
  position: "top-left" | "top-right" | "bottom-left";
  shape: "rounded" | "square" | "pill";
  showOnCollection: boolean;
  showOnProduct: boolean;
};

type LoaderData = {
  settings: BundleLabelSettings | null;
};

const METAFIELD_NAMESPACE = "custom";
const METAFIELD_KEY = "bundle_label_settings";

// loader
export const loader = async ({request}: LoaderFunctionArgs) => {
  const {admin} = await authenticate.admin(request);

  const response = await admin.graphql(
    `#graphql
      query GetBundleLabelSettings {
        shop {
          metafield(namespace: "${METAFIELD_NAMESPACE}", key: "${METAFIELD_KEY}") {
            value
          }
        }
      }`,
  );

  const responseJson = await response.json();
  const metafield = responseJson.data.shop.metafield;

  const data: LoaderData = {
    settings: metafield ? JSON.parse(metafield.value) : null,
  };

  return data;
};

// action
export const action = async ({request}: ActionFunctionArgs) => {
  const {admin} = await authenticate.admin(request);
  const formData = await request.formData();

  const rawSettings = formData.get("settings") as string | null;

  if (!rawSettings) {
    return {
      errors: [{message: "Missing settings payload"}],
    };
  }

  let settings: BundleLabelSettings;
  try {
    settings = JSON.parse(rawSettings) as BundleLabelSettings;
  } catch (err) {
    console.error("Invalid JSON settings:", err);
    return {
      errors: [{message: "Invalid JSON in settings"}],
    };
  }

  const shopResp = await admin.graphql(`#graphql
    query GetShopId {
      shop {
        id
      }
    }
  `);
  const shopData = await shopResp.json();
  const shopId = shopData?.data?.shop?.id;

  if (!shopId) {
    return {
      errors: [{message: "Failed to resolve shop id"}],
    };
  }

  const mutation = `#graphql
    mutation SetShopBundleLabelSettings($shopId: ID!, $settingsJson: String!) {
      metafieldsSet(
        metafields: [
          {
            ownerId: $shopId
            namespace: "${METAFIELD_NAMESPACE}"
            key: "${METAFIELD_KEY}"
            type: "json"
            value: $settingsJson
          }
        ]
      ) {
        metafields {
          id
          namespace
          key
          value
        }
        userErrors {
          field
          message
        }
      }
    }
  `;

  const response = await admin.graphql(mutation, {
    variables: {
      shopId,
      settingsJson: JSON.stringify(settings),
    },
  });

  const responseJson = await response.json();
  const errors = responseJson.data.metafieldsSet.userErrors || [];

  return {errors} as {errors: any[]};
};

// UI
export default function LabelSettingsPage() {
  const data = useLoaderData() as LoaderData | undefined;
  const actionData = useActionData() as {errors?: any[]} | undefined;
  const navigation = useNavigation();
  const submit = useSubmit();

  const savedSettings = data?.settings ?? null;
  const shopify = useAppBridge();

  const [errors, setErrors] = useState<any[]>([]);

  const isSubmitting = navigation.state === "submitting";

  const [labelText, setLabelText] = useState(savedSettings?.labelText || "Bundle");
  const [icon, setIcon] = useState<BundleIconOption>(savedSettings?.icon || "box");
  const [bgColor, setBgColor] = useState(savedSettings?.bgColor || "#2bee79");
  const [textColor, setTextColor] = useState(savedSettings?.textColor || "#102217");
  const [position, setPosition] = useState<"top-left" | "top-right" | "bottom-left">(
    (savedSettings?.position as any) || "top-left",
  );
  const [shape, setShape] = useState<"rounded" | "square" | "pill">(
    (savedSettings?.shape as any) || "rounded",
  );
  const [showOnCollection, setShowOnCollection] = useState(
    savedSettings?.showOnCollection !== false,
  );
  const [showOnProduct, setShowOnProduct] = useState(
    savedSettings?.showOnProduct !== false,
  );
  const [previewDevice, setPreviewDevice] = useState<"desktop" | "mobile">("desktop");

  useEffect(() => {
    if (!actionData) return;

    const errs = actionData.errors || [];
    setErrors(errs);

    if (errs.length === 0) {
      shopify.toast.show("Label settings saved");
    } else {
      shopify.toast.show("Failed to save label settings", {isError: true});
    }
  }, [actionData, shopify]);

  const handleSave = () => {
    const settings: BundleLabelSettings = {
      labelText,
      icon,
      bgColor,
      textColor,
      position,
      shape,
      showOnCollection,
      showOnProduct,
    };

    const formData = new FormData();
    formData.append("settings", JSON.stringify(settings));

    submit(formData, {
      method: "post",
      action: "/app/label-settings",
      encType: "multipart/form-data",
    });
  };

  const handleDiscard = () => {
    setLabelText(savedSettings?.labelText || "Bundle");
    setIcon((savedSettings?.icon as BundleIconOption) || "box");
    setBgColor(savedSettings?.bgColor || "#2bee79");
    setTextColor(savedSettings?.textColor || "#102217");
    setPosition((savedSettings?.position as any) || "top-left");
    setShape((savedSettings?.shape as any) || "rounded");
    setShowOnCollection(savedSettings?.showOnCollection !== false);
    setShowOnProduct(savedSettings?.showOnProduct !== false);
    setErrors([]);
  };

  const previewIconType: "package" | "discount" | "gift-card" | "bag" | "" =
    icon === "box"
      ? "package"
      : icon === "tag" || icon === "offer"
      ? "discount"
      : icon === "gift"
      ? "gift-card"
      : icon === "bag"
      ? "bag"
      : "";

  return (
    <form
      data-save-bar
      onSubmit={(event) => {
        event.preventDefault();
        handleSave();
      }}
    >
      <s-page heading="Bundle label settings" inlineSize="large" back-action="/app">
        <s-button
          slot="primary-action"
          type="submit"
          variant="primary"
          loading={isSubmitting}
          disabled={isSubmitting ? true : undefined}
        >
          Save
        </s-button>
        <s-button
          slot="secondary-actions"
          type="button"
          variant="secondary"
          disabled={isSubmitting ? true : undefined}
          onClick={handleDiscard as any}
        >
          Discard
        </s-button>

        <s-grid gap="large" gridTemplateColumns="minmax(0, 7fr) minmax(0, 5fr)">
          <s-stack gap="base">
            {errors.length > 0 && (
              <s-banner tone="critical" heading="Errors" dismissible>
                {errors.map((error: any, index: number) => (
                  <s-paragraph key={index}>{error.message}</s-paragraph>
                ))}
              </s-banner>
            )}

            <s-section heading="Label content">
              <s-text-field
                label="Label text"
                name="label-text"
                value={labelText}
                placeholder="e.g. Bundle, Set, Pack"
                onInput={(event: any) => setLabelText(event.currentTarget.value)}
              ></s-text-field>

              <s-select
                label="Icon"
                name="label-icon"
                value={icon}
                onInput={(event: any) =>
                  setIcon(event.currentTarget.value as BundleIconOption)
                }
              >
                <s-option value="box">Box</s-option>
                <s-option value="tag">Tag</s-option>
                <s-option value="offer">Offer</s-option>
                <s-option value="gift">Gift</s-option>
                <s-option value="bag">Bag</s-option>
                <s-option value="none">No icon</s-option>
              </s-select>

              <s-paragraph color="subdued">
                Text and icon that will be shown on bundle badges on your store.
              </s-paragraph>
            </s-section>

            <s-section heading="Appearance">
              <s-grid gap="base" gridTemplateColumns="repeat(2, minmax(0, 1fr))">
                <s-box>
                  <s-color-field
                    label="Background color"
                    name="bg-color"
                    value={bgColor}
                    placeholder="#2bee79"
                    onInput={(event: any) => setBgColor(event.currentTarget.value)}
                  ></s-color-field>
                </s-box>
                <s-box>
                  <s-color-field
                    label="Text color"
                    name="text-color"
                    value={textColor}
                    placeholder="#102217"
                    onInput={(event: any) => setTextColor(event.currentTarget.value)}
                  ></s-color-field>
                </s-box>
              </s-grid>

              <s-choice-list
                label="Position on image"
                name="position"
                values={[position]}
                onInput={(event: any) =>
                  setPosition(
                    event.currentTarget.values[0] as
                      | "top-left"
                      | "top-right"
                      | "bottom-left",
                  )
                }
              >
                <s-choice value="top-left">Top left</s-choice>
                <s-choice value="top-right">Top right</s-choice>
                <s-choice value="bottom-left">Bottom left</s-choice>
              </s-choice-list>

              <s-choice-list
                label="Shape"
                name="shape"
                values={[shape]}
                onInput={(event: any) =>
                  setShape(
                    event.currentTarget.values[0] as "rounded" | "square" | "pill",
                  )
                }
              >
                <s-choice value="rounded">Rounded (default)</s-choice>
                <s-choice value="square">Square</s-choice>
                <s-choice value="pill">Pill</s-choice>
              </s-choice-list>
            </s-section>

            <s-section heading="Visibility rules">
              <s-stack gap="base">
                <s-stack gap="small">
                  <s-checkbox
                    label="Show on collection pages"
                    checked={showOnCollection}
                    onInput={(event: any) =>
                      setShowOnCollection(event.currentTarget.checked)
                    }
                  ></s-checkbox>
                  <s-paragraph color="subdued">
                    Display the label on bundle products in collection grids.
                  </s-paragraph>
                </s-stack>

                <s-stack gap="small">
                  <s-checkbox
                    label="Show on product pages"
                    checked={showOnProduct}
                    onInput={(event: any) =>
                      setShowOnProduct(event.currentTarget.checked)
                    }
                  ></s-checkbox>
                  <s-paragraph color="subdued">
                    Display the label on the main product media.
                  </s-paragraph>
                </s-stack>
              </s-stack>
            </s-section>
          </s-stack>

          <s-section heading="Live preview">
            <s-stack gap="base">
              <s-paragraph color="subdued">
                Preview how the bundle label will look on product cards. This is
                a visual approximation; your theme might apply additional styles.
              </s-paragraph>

              <s-stack direction="inline" gap="small">
                <s-button
                  type="button"
                  variant={previewDevice === "desktop" ? "primary" : "secondary"}
                  onClick={() => setPreviewDevice("desktop")}
                >
                  <s-icon type="desktop"></s-icon>
                </s-button>
                <s-button
                  type="button"
                  variant={previewDevice === "mobile" ? "primary" : "secondary"}
                  onClick={() => setPreviewDevice("mobile")}
                >
                  <s-icon type="mobile"></s-icon>
                </s-button>
              </s-stack>

              <s-box paddingBlockStart="base">
                <s-stack direction="block" gap="base" alignItems="center">
                  <s-box
                    border="base"
                    borderRadius="base"
                    padding="base"
                    maxInlineSize={previewDevice === "mobile" ? "220px" : "320px"}
                    blockSize={previewDevice === "mobile" ? "320px" : "360px"}
                  >
                    <div style={{position: "relative", height: "100%"}}>
                      <div
                        style={{
                          position: "absolute",
                          top:
                            position === "top-left" || position === "top-right"
                              ? 8
                              : "auto",
                          bottom: position === "bottom-left" ? 8 : "auto",
                          left:
                            position === "top-left" || position === "bottom-left"
                              ? 8
                              : "auto",
                          right: position === "top-right" ? 8 : "auto",
                          backgroundColor: bgColor,
                          color: textColor,
                          borderRadius:
                            shape === "rounded"
                              ? 6
                              : shape === "pill"
                              ? 999
                              : 2,
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 4,
                          paddingInline: 8,
                          paddingBlock: 4,
                        }}
                      >
                        {previewIconType && (
                          <s-icon
                            type={previewIconType}
                            tone="auto"
                            size="small"
                          ></s-icon>
                        )}
                        <s-text type="strong">{labelText}</s-text>
                      </div>

                      <s-image
                        src="https://cdn.shopify.com/static/sample-images/garnished.jpeg?"
                        alt="Product image preview"
                        objectFit="cover"
                        inlineSize="fill"
                      ></s-image>
                    </div>

                    <s-stack direction="block" gap="small-200">
                      <s-box background="subdued" blockSize="12px"></s-box>
                      <s-stack direction="inline" gap="small-200">
                        <s-box
                          background="subdued"
                          blockSize="12px"
                          inlineSize="60px"
                        ></s-box>
                        <s-box
                          background="subdued"
                          blockSize="12px"
                          inlineSize="60px"
                        ></s-box>
                      </s-stack>
                    </s-stack>
                  </s-box>

                  <s-paragraph color="subdued">
                    Use the desktop and mobile icons above to preview label
                    placement on different screen sizes.
                  </s-paragraph>
                </s-stack>
              </s-box>
            </s-stack>
          </s-section>
        </s-grid>
      </s-page>
    </form>
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};