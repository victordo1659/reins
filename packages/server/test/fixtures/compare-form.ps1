# The window of computer-compare.mjs (docs/plan/w54-plan.md section 7): five small tasks. It writes its state to the file it is given,
# once when it shows and again after every change. Opened only by computer-compare.mjs --go, never by a test.
param([Parameter(Mandatory = $true)][string]$StateFile)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms, System.Drawing

$script:state = @{ added = 0; saved = $null; folder = $null; row = $null; mark = $false; misses = 0 }
function Save-State {
  $json = ConvertTo-Json $script:state -Compress
  [IO.File]::WriteAllText("$StateFile.part", $json)
  Move-Item -LiteralPath "$StateFile.part" -Destination $StateFile -Force
}

function New-Control($type, $parent, $text, $x, $y, $w, $h) {
  $c = New-Object "System.Windows.Forms.$type"
  $c.Text = $text
  $c.SetBounds($x, $y, $w, $h)
  $parent.Controls.Add($c)
  $c
}

$form = New-Object System.Windows.Forms.Form
$form.Text = 'Reins compare form'
$form.ClientSize = New-Object System.Drawing.Size(640, 420)
$form.StartPosition = 'CenterScreen'
$form.TopMost = $true

# 1. Press "Add"
$add = New-Control Button $form 'Add' 20 20 80 28
$count = New-Control Label $form 'Added: 0' 110 26 120 20
$add.Add_Click({ $script:state.added++; $count.Text = "Added: $($script:state.added)"; Save-State })

# 2. Fill three boxes and save
$boxes = @{}
$y = 70
foreach ($name in 'Name', 'City', 'Note') {
  $null = New-Control Label $form $name 20 ($y + 3) 50 20
  $boxes[$name] = New-Control TextBox $form '' 80 $y 200 24
  $boxes[$name].AccessibleName = $name
  $y += 34
}
$save = New-Control Button $form 'Save' 80 $y 80 28
$save.Add_Click({ $script:state.saved = @{ name = $boxes['Name'].Text; city = $boxes['City'].Text; note = $boxes['Note'].Text }; Save-State })

# 3. Open a dialog, type a name, press OK
$folder = New-Control Button $form 'New folder' 20 220 120 28
$folder.Add_Click({
  $d = New-Object System.Windows.Forms.Form
  $d.Text = 'New folder'
  $d.ClientSize = New-Object System.Drawing.Size(260, 100)
  $d.StartPosition = 'CenterParent'
  $d.TopMost = $true
  $null = New-Control Label $d 'Folder name' 10 10 120 20
  $box = New-Control TextBox $d '' 10 32 240 24
  $box.AccessibleName = 'Folder name'
  $ok = New-Control Button $d 'OK' 170 64 80 28
  $ok.DialogResult = 'OK'
  $d.AcceptButton = $ok
  if ($d.ShowDialog($form) -eq 'OK') { $script:state.folder = $box.Text; Save-State }
  $d.Dispose()
})

# 4. Pick row 150 of 200
$list = New-Control ListBox $form '' 320 20 300 220
$list.AccessibleName = 'Rows'
foreach ($i in 1..200) { $null = $list.Items.Add("Row $i") }
$list.Add_SelectedIndexChanged({ $script:state.row = [string]$list.SelectedItem; Save-State })

# 5. Click a 10 by 10 pixel mark on a drawn area (no control and no name for the mark itself)
$area = New-Control Panel $form '' 320 260 300 140
$area.BackColor = [System.Drawing.Color]::White
$area.BorderStyle = 'FixedSingle'
$area.AccessibleName = 'Drawing area'
$area.Add_Paint({ param($s, $e) $e.Graphics.FillRectangle([System.Drawing.Brushes]::Red, 217, 83, 10, 10) })
$area.Add_MouseClick({
  param($s, $e)
  if ($e.X -ge 217 -and $e.X -lt 227 -and $e.Y -ge 83 -and $e.Y -lt 93) { $script:state.mark = $true } else { $script:state.misses++ }
  Save-State
})

$form.Add_Shown({ $form.Activate(); Save-State })
[System.Windows.Forms.Application]::Run($form)
