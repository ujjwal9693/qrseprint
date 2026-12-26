using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Printing;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace QRSePrintConnector
{
    static class Program
    {
        [DllImport("winspool.drv", CharSet = CharSet.Auto, SetLastError = true)]
        private static extern bool SetDefaultPrinter(string Name);

        private static readonly string ConfigDir = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),
            "QRSePrint"
        );
        private static readonly string ConfigFile = Path.Combine(ConfigDir, "config.txt");
        private static readonly string LogFile = Path.Combine(ConfigDir, "connector.log");
        private static string BackendUrl = "";
        private static readonly string BridgeKey = "qrprint_bridge_key";
        private static NotifyIcon TrayIcon;
        private static volatile bool Running = true;

        private static void Log(string msg)
        {
            try
            {
                Directory.CreateDirectory(ConfigDir);
                File.AppendAllText(LogFile, DateTime.Now.ToString("HH:mm:ss ") + msg + Environment.NewLine);
            }
            catch { }
        }

        [STAThread]
        static void Main()
        {
            ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072 | (SecurityProtocolType)768;
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            BackendUrl = LoadOrAskBackendUrl();
            if (string.IsNullOrWhiteSpace(BackendUrl))
                return;

            Log("Started connector for: " + BackendUrl);

            var menu = new ContextMenuStrip();
            menu.Items.Add("Sync Printers Now", null, (s, e) => ThreadPool.QueueUserWorkItem(_ => RegisterPrinters(true)));
            menu.Items.Add("Open Log File", null, (s, e) =>
            {
                try { if (File.Exists(LogFile)) Process.Start("notepad.exe", LogFile); } catch { }
            });
            menu.Items.Add("Change Backend URL", null, (s, e) =>
            {
                string next = PromptUrl(BackendUrl);
                if (!string.IsNullOrWhiteSpace(next))
                {
                    BackendUrl = next.TrimEnd('/');
                    SaveConfig(BackendUrl);
                    ThreadPool.QueueUserWorkItem(_ => RegisterPrinters(true));
                }
            });
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Exit", null, (s, e) =>
            {
                Running = false;
                if (TrayIcon != null) TrayIcon.Visible = false;
                Application.Exit();
            });

            TrayIcon = new NotifyIcon
            {
                Icon = SystemIcons.Application,
                Text = "QR Se Print — Shop Connector",
                ContextMenuStrip = menu,
                Visible = true
            };
            TrayIcon.ShowBalloonTip(2500, "QR Se Print Connected", "Listening silently for print jobs...", ToolTipIcon.Info);

            var worker = new Thread(PollLoop) { IsBackground = true };
            worker.Start();

            Application.Run();
        }

        private static string LoadOrAskBackendUrl()
        {
            try
            {
                if (File.Exists(ConfigFile))
                {
                    string saved = File.ReadAllText(ConfigFile).Trim().TrimEnd('/');
                    if (!string.IsNullOrWhiteSpace(saved)) return saved;
                }
            }
            catch { }

            string entered = PromptUrl("https://qrseprint-backend.onrender.com");
            if (!string.IsNullOrWhiteSpace(entered))
            {
                entered = entered.Trim().TrimEnd('/');
                SaveConfig(entered);
                return entered;
            }
            return "";
        }

        private static void SaveConfig(string url)
        {
            try
            {
                Directory.CreateDirectory(ConfigDir);
                File.WriteAllText(ConfigFile, url);
            }
            catch { }
        }

        private static string PromptUrl(string defaultVal)
        {
            using (var form = new Form())
            using (var lbl = new Label())
            using (var txt = new TextBox())
            using (var ok = new Button())
            {
                form.Text = "QR Se Print — Shop Connector Setup";
                form.FormBorderStyle = FormBorderStyle.FixedDialog;
                form.StartPosition = FormStartPosition.CenterScreen;
                form.MaximizeBox = false;
                form.MinimizeBox = false;
                form.Width = 440;
                form.Height = 165;

                lbl.Text = "Enter your Render Backend URL (one-time setup):";
                lbl.Left = 16; lbl.Top = 14; lbl.Width = 390;

                txt.Text = defaultVal;
                txt.Left = 16; txt.Top = 42; txt.Width = 390;

                ok.Text = "Connect & Run in Background";
                ok.Left = 220; ok.Top = 80; ok.Width = 186; ok.Height = 32;
                ok.DialogResult = DialogResult.OK;

                form.Controls.AddRange(new Control[] { lbl, txt, ok });
                form.AcceptButton = ok;
                return form.ShowDialog() == DialogResult.OK ? txt.Text : "";
            }
        }

        private static void RegisterPrinters(bool showTip)
        {
            try
            {
                var list = new List<string>();
                foreach (string p in PrinterSettings.InstalledPrinters)
                    list.Add(p);

                if (list.Count == 0) return;

                var serializer = new JavaScriptSerializer();
                string json = serializer.Serialize(new { printers = list });

                using (var wc = new WebClient())
                {
                    wc.Headers[HttpRequestHeader.ContentType] = "application/json";
                    wc.Headers["x-bridge-key"] = BridgeKey;
                    wc.UploadString(BackendUrl + "/api/admin/bridge/printers", "POST", json);
                }

                Log("Synced " + list.Count + " printers");
                if (showTip && TrayIcon != null)
                    TrayIcon.ShowBalloonTip(2000, "Printers Synced", list.Count + " printer(s) synced to Admin Panel.", ToolTipIcon.Info);
            }
            catch (Exception ex)
            {
                Log("RegisterPrinters error: " + ex.Message);
            }
        }

        private static void PollLoop()
        {
            RegisterPrinters(false);
            int ticks = 0;
            var serializer = new JavaScriptSerializer();

            while (Running)
            {
                try
                {
                    string raw;
                    using (var wc = new WebClient())
                    {
                        wc.Headers["x-bridge-key"] = BridgeKey;
                        raw = wc.DownloadString(BackendUrl + "/api/admin/bridge/pending-jobs");
                    }

                    var data = serializer.Deserialize<Dictionary<string, object>>(raw);
                    // JavaScriptSerializer deserializes JSON arrays to ArrayList (IEnumerable), NOT object[]!
                    if (data != null && data.ContainsKey("jobs") && data["jobs"] is IEnumerable)
                    {
                        foreach (object item in (IEnumerable)data["jobs"])
                        {
                            var job = item as Dictionary<string, object>;
                            if (job == null) continue;
                            ProcessJob(job);
                        }
                    }
                }
                catch (Exception ex)
                {
                    Log("PollLoop error: " + ex.Message);
                }

                ticks++;
                if (ticks % 20 == 0) RegisterPrinters(false);
                Thread.Sleep(3000);
            }
        }

        private static void ProcessJob(Dictionary<string, object> job)
        {
            string token = Convert.ToString(job["tokenNumber"]);
            try
            {
                string id = Convert.ToString(job["_id"]);
                string printerName = Convert.ToString(job["printerName"]);
                int copies = Math.Max(1, Convert.ToInt32(job["copies"]));
                bool isPdf = Convert.ToBoolean(job["isPdf"]);
                string proxyPath = Convert.ToString(job["proxyPath"]);

                Log("Processing " + token + " -> " + printerName + " (isPdf=" + isPdf + ")");

                string ext = isPdf ? ".pdf" : ".png";
                string tmp = Path.Combine(Path.GetTempPath(), "qrprint-" + token + ext);

                using (var wc = new WebClient())
                {
                    wc.DownloadFile(BackendUrl + proxyPath, tmp);
                }

                if (isPdf)
                {
                    if (!string.IsNullOrWhiteSpace(printerName))
                        SetDefaultPrinter(printerName);
                    for (int c = 0; c < copies; c++)
                    {
                        var psi = new ProcessStartInfo
                        {
                            FileName = tmp,
                            Verb = "Print",
                            CreateNoWindow = true,
                            WindowStyle = ProcessWindowStyle.Hidden,
                            UseShellExecute = true
                        };
                        Process.Start(psi);
                        Thread.Sleep(1500);
                    }
                }
                else
                {
                    PrintImageSilently(tmp, printerName, copies);
                }

                using (var wc = new WebClient())
                {
                    wc.Headers["x-bridge-key"] = BridgeKey;
                    wc.UploadString(BackendUrl + "/api/admin/bridge/ack/" + id, "POST", "{}");
                }

                Log("Printed & Acked " + token);
                if (TrayIcon != null)
                    TrayIcon.ShowBalloonTip(2000, "Printed " + token, "Sent to " + printerName, ToolTipIcon.Info);
            }
            catch (Exception ex)
            {
                Log("ProcessJob error (" + token + "): " + ex.Message);
            }
        }

        private static void PrintImageSilently(string imagePath, string printerName, int copies)
        {
            using (var img = Image.FromFile(imagePath))
            using (var pd = new PrintDocument())
            {
                if (!string.IsNullOrWhiteSpace(printerName))
                    pd.PrinterSettings.PrinterName = printerName;
                pd.PrinterSettings.Copies = (short)Math.Min(100, Math.Max(1, copies));
                pd.PrintController = new StandardPrintController();
                pd.PrintPage += (sender, e) =>
                {
                    Rectangle m = e.PageBounds;
                    float ratio = Math.Min((float)m.Width / img.Width, (float)m.Height / img.Height);
                    int w = (int)(img.Width * ratio);
                    int h = (int)(img.Height * ratio);
                    int x = m.X + (m.Width - w) / 2;
                    int y = m.Y + (m.Height - h) / 2;
                    e.Graphics.DrawImage(img, x, y, w, h);
                };
                pd.Print();
            }
        }
    }
}
