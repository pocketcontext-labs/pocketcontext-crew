import {
  Toast,
  ToastDescription,
  ToastRegion,
  ToastTitle,
  toast,
} from "@ui-sdk/react/toast";

export function AppToastRegion() {
  return (
    <ToastRegion className="pc-toast-region">
      {(item) => (
        <Toast key={item.id} className="pc-toast">
          {item.title && <ToastTitle className="font-semibold">{item.title}</ToastTitle>}
          {item.description && (
            <ToastDescription className="text-xs opacity-80 mt-0.5">
              {item.description}
            </ToastDescription>
          )}
        </Toast>
      )}
    </ToastRegion>
  );
}

export { toast };
