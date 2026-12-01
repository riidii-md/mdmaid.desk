# Embedded HTML and Excalidraw example

Normal Markdown surrounds both diagrams. **Bold text**, lists, and links keep working.

<section style="display: grid; gap: 12px">
  <details><summary>HTML details</summary><p>Printable detail content</p></details>
  <p style="color: #123456">Safe HTML <mark>highlight</mark></p>
</section>

## Inline scene

```excalidraw
{
  "type": "excalidraw",
  "version": 2,
  "source": "https://excalidraw.com",
  "elements": [
    {
      "id": "box",
      "type": "rectangle",
      "x": 10,
      "y": 10,
      "width": 240,
      "height": 100,
      "backgroundColor": "#d3f9d8",
      "fillStyle": "solid",
      "boundElements": [
        {
          "id": "label",
          "type": "text"
        },
        {
          "id": "arrow",
          "type": "arrow"
        }
      ]
    },
    {
      "id": "label",
      "type": "text",
      "x": 30,
      "y": 40,
      "width": 180,
      "height": 25,
      "text": "Excalidraw label",
      "fontSize": 20,
      "fontFamily": 3,
      "containerId": "box"
    },
    {
      "id": "target",
      "type": "rectangle",
      "x": 350,
      "y": 10,
      "width": 180,
      "height": 100,
      "backgroundColor": "#d0ebff",
      "fillStyle": "solid",
      "boundElements": [
        {
          "id": "target-label",
          "type": "text"
        },
        {
          "id": "arrow",
          "type": "arrow"
        }
      ]
    },
    {
      "id": "target-label",
      "type": "text",
      "x": 370,
      "y": 40,
      "width": 120,
      "height": 25,
      "text": "Reader",
      "fontSize": 20,
      "fontFamily": 3,
      "containerId": "target"
    },
    {
      "id": "arrow",
      "type": "arrow",
      "x": 260,
      "y": 60,
      "width": 80,
      "height": 0,
      "points": [
        [
          0,
          0
        ],
        [
          80,
          0
        ]
      ],
      "endArrowhead": "arrow",
      "startBinding": {
        "elementId": "box",
        "focus": 0,
        "gap": 10
      },
      "endBinding": {
        "elementId": "target",
        "focus": 0,
        "gap": 10
      }
    },
    {
      "id": "picture",
      "type": "image",
      "fileId": "picture-file",
      "x": 550,
      "y": 30,
      "width": 40,
      "height": 40
    }
  ],
  "appState": {
    "viewBackgroundColor": "#ffffff"
  },
  "files": {
    "picture-file": {
      "id": "picture-file",
      "mimeType": "image/png",
      "dataURL": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP438DwHwAGgAJ/EEwb4QAAAABJRU5ErkJggg==",
      "created": 0
    }
  }
}
```

## Referenced scene

![Referenced request flow](request-flow.excalidraw)

## After diagram

Reader remains usable.
