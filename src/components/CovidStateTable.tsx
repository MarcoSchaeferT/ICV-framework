"use client";

import { COVID_STATES_RELATION } from "@/app/covidStates";
import { handleCovidTableRowClick } from "@/app/[locale]/covidDashboard/interaction";
import stateMappersGermany from "@/app/helpers";
import { useInterfaceContext } from "@/components/contexts/InterfaceContext";
import DataTableComponent from "@/components/DataTable";
import { CardPropsClass } from "@/components/layout/CardWrapper";

/** Link state-level database rows to the corresponding Germany map feature. */
export default function CovidStateTable({ cardProps }: { cardProps: CardPropsClass }) {
  const context = useInterfaceContext();
  const selectedStateCode = stateMappersGermany.mapper__MapTable__ID_to_ID(context.selectedStateID);

  return (
    <DataTableComponent
      cardProps={cardProps}
      relationName={COVID_STATES_RELATION}
      targetDate={context.targetDate}
      rowKeyColumn="idbundesland"
      selectedRowColumn="idbundesland"
      selectedRowValue={selectedStateCode > 0 ? String(selectedStateCode).padStart(2, "0") : undefined}
      onClickEvent={(row) =>
        handleCovidTableRowClick(row, context.setTableRow, context.setSelectedStateID)
      }
    />
  );
}
