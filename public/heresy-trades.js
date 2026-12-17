// DEMO DATA — every ticker, price and date below is invented. It is used only when the page runs
// without the sync server (e.g. the GitHub Pages copy) and this browser has no saved portfolio.
// The real portfolio lives in the signed-in, synced copy of the app and is never stored in this repo.
var defaultTradesData = {
  "demo": true,
  "trades": [
    {
      "type": "option",
      "entry_date": "2026-03-10",
      "ticker": "ACME",
      "quantity": 5,
      "entry_price": 2.4,
      "exit_date": null,
      "exit_price": null,
      "entry_goal": null,
      "profit_exit": 8.0,
      "loss_exit": null,
      "sell_order_placed": false,
      "category": "Asymmetric",
      "account": "Demo",
      "expiration": "01/15/2027",
      "strike": 50,
      "option_type": "C"
    },
    {
      "type": "option",
      "entry_date": "2026-05-02",
      "ticker": "ZETA",
      "quantity": 10,
      "entry_price": 1.1,
      "exit_date": "2026-09-14",
      "exit_price": 3.35,
      "entry_goal": null,
      "profit_exit": null,
      "loss_exit": null,
      "sell_order_placed": false,
      "category": "Asymmetric",
      "account": "Demo",
      "expiration": "2027-06-18",
      "strike": 20,
      "option_type": "C"
    },
    {
      "type": "stock",
      "entry_date": "2026-01-12",
      "ticker": "COPR",
      "quantity": 200,
      "entry_price": 12.5,
      "exit_date": null,
      "exit_price": null,
      "entry_goal": 18,
      "profit_exit": null,
      "loss_exit": null,
      "sell_order_placed": false,
      "category": "Resource",
      "account": "Demo"
    },
    {
      "type": "stock",
      "entry_date": "2025-11-25",
      "ticker": "GLDM",
      "quantity": 50,
      "entry_price": 41.2,
      "exit_date": "2026-04-02",
      "exit_price": 47.85,
      "entry_goal": null,
      "profit_exit": null,
      "loss_exit": null,
      "sell_order_placed": false,
      "category": "Resource",
      "account": "Demo"
    },
    {
      "type": "stock",
      "entry_date": "2026-02-20",
      "ticker": "ORIN",
      "quantity": 100,
      "entry_price": 33.0,
      "exit_date": null,
      "exit_price": null,
      "entry_goal": null,
      "profit_exit": 45,
      "loss_exit": 28,
      "sell_order_placed": false,
      "category": "Resource",
      "account": "Demo"
    },
    {
      "type": "stock",
      "entry_date": "2026-04-08",
      "ticker": "HAVN",
      "quantity": 150,
      "entry_price": 24.1,
      "exit_date": null,
      "exit_price": null,
      "entry_goal": null,
      "profit_exit": null,
      "loss_exit": null,
      "sell_order_placed": false,
      "category": "Tactical Cashflow",
      "account": "Demo",
      "kind": "position",
      "cashflow": [
        {
          "type": "option",
          "option_type": "C",
          "strike": 28,
          "expiration": "11/20/2026",
          "entry_date": "2026-04-10",
          "exit_date": "2026-05-15",
          "exit_price": 0.05,
          "quantity": 1,
          "premium": 95
        },
        {
          "type": "option",
          "option_type": "C",
          "strike": 29,
          "expiration": "2027-01-15",
          "entry_date": "2026-06-01",
          "exit_date": null,
          "quantity": 1,
          "premium": 110
        }
      ]
    },
    {
      "type": "stock",
      "entry_date": "2026-06-03",
      "ticker": "VEGA",
      "quantity": 80,
      "entry_price": 18.75,
      "exit_date": "2026-08-21",
      "exit_price": 21.1,
      "entry_goal": null,
      "profit_exit": null,
      "loss_exit": null,
      "sell_order_placed": false,
      "category": "Tactical Cashflow",
      "account": "Demo"
    },
    {
      "type": "stock",
      "entry_date": "2026-07-15",
      "ticker": "MRGR",
      "quantity": 120,
      "entry_price": 56.0,
      "exit_date": null,
      "exit_price": null,
      "entry_goal": 62,
      "profit_exit": null,
      "loss_exit": null,
      "sell_order_placed": false,
      "category": "Special Situations",
      "account": "Demo"
    },
    {
      "type": "option",
      "entry_date": "2026-08-05",
      "ticker": "SPLT",
      "quantity": 8,
      "entry_price": 0.95,
      "exit_date": null,
      "exit_price": null,
      "entry_goal": null,
      "profit_exit": null,
      "loss_exit": null,
      "sell_order_placed": false,
      "category": "Special Situations",
      "account": "Demo",
      "expiration": "2027-03-19",
      "strike": 15,
      "option_type": "P"
    },
    {
      "type": "stock",
      "entry_date": "2025-12-09",
      "ticker": "SPIN",
      "quantity": 60,
      "entry_price": 27.4,
      "exit_date": "2026-03-18",
      "exit_price": 24.9,
      "entry_goal": null,
      "profit_exit": null,
      "loss_exit": null,
      "sell_order_placed": false,
      "category": "Special Situations",
      "account": "Demo"
    }
  ],
  "display": {
    "sectionOrder": [
      "summarySection",
      "dynPanel_1",
      "mainTableSection"
    ],
    "sectionNames": {
      "dynPanel_1": "Historical Performance"
    },
    "dynamicPanelConfigs": {
      "dynPanel_1": {
        "type": "chart",
        "period": "6M",
        "filter": "all"
      }
    },
    "dynamicIdCounter": 2,
    "sortState": {
      "column": "Gain",
      "descending": true
    },
    "mainTableConfig": {
      "status": "open",
      "category": "all",
      "dateFrom": "",
      "dateTo": ""
    },
    "collapsedSections": []
  }
};
