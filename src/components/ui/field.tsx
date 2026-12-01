import * as React from "react"

import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"

function FieldGroup({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="field-group" className={cn("flex flex-col gap-6", className)} {...props} />
}

function Field({ className, ...props }: React.ComponentProps<"div">) {
  return <div role="group" data-slot="field" className={cn("flex flex-col gap-2 data-[invalid=true]:text-red-600", className)} {...props} />
}

function FieldLabel({ className, ...props }: React.ComponentProps<typeof Label>) {
  return <Label data-slot="field-label" className={className} {...props} />
}

function FieldError({ className, ...props }: React.ComponentProps<"div">) {
  return <div data-slot="field-error" role="alert" className={cn("text-xs text-red-600", className)} {...props} />
}

export { Field, FieldError, FieldGroup, FieldLabel }
