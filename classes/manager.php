<?php
// This file is part of Moodle - http://moodle.org/
//
// This program is free software: you can redistribute it and/or modify
// it under the terms of the GNU General Public License as published by
// the Free Software Foundation, either version 3 of the License, or
// (at your option) any later version.
//
// This program is distributed in the hope that it will be useful,
// but WITHOUT ANY WARRANTY; without even the implied warranty of
// MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
// GNU General Public License for more details.
//
// You should have received a copy of the GNU General Public License
// along with this program.  If not, see <http://www.gnu.org/licenses/>.

namespace local_kursassistent;

/**
 * Zentrale Verwaltungsklasse für Bausteine und Label-Erzeugung.
 *
 * @package    local_kursassistent
 * @copyright  2026 Moodle in Niedersachsen e. V.
 * @license    http://www.gnu.org/copyleft/gpl.html GNU GPL v3 or later
 */
class manager {
    /** Erlaubte Bausteintypen. */
    const TYPES = ['text', 'datei', 'bild', 'video', 'aktivitaet'];

    /**
     * Liefert alle installierten, sichtbaren Aktivitätstypen (modname => Anzeigename)
     * für die Admin-Auswahl bei Bausteinen vom Typ "aktivitaet".
     *
     * @return array
     */
    public static function get_available_modules(): array {
        global $CFG;
        require_once($CFG->dirroot . '/course/lib.php');

        $modules = get_module_types_names();
        asort($modules);
        return $modules;
    }

    /**
     * Liefert alle aktiven Bausteine, sortiert.
     *
     * @param bool $onlyactive Nur aktive Bausteine liefern.
     * @return array
     */
    public static function get_types(bool $onlyactive = true): array {
        global $DB;

        $conditions = [];
        if ($onlyactive) {
            $conditions['aktiv'] = 1;
        }

        // Videobausteine nur anzeigen, wenn die Video-Funktion aktiviert ist.
        $videoaktiv = \local_kursassistent\video_helper::is_active();
        $records = $DB->get_records('local_kursassistent_types', $conditions, 'sortorder ASC');

        if (!$videoaktiv) {
            $records = array_filter($records, function ($r) {
                return $r->typ !== 'video';
            });
        }

        return array_values($records);
    }

    /**
     * Liefert einen einzelnen Baustein.
     *
     * @param int $id
     * @return \stdClass
     */
    public static function get_type(int $id): \stdClass {
        global $DB;
        return $DB->get_record('local_kursassistent_types', ['id' => $id], '*', MUST_EXIST);
    }

    /**
     * Legt einen neuen Baustein an oder aktualisiert einen bestehenden.
     *
     * @param \stdClass $data
     * @return int ID des Bausteins
     */
    public static function save_type(\stdClass $data): int {
        global $DB;

        if (!in_array($data->typ, self::TYPES, true)) {
            throw new \invalid_parameter_exception('Ungültiger Bausteintyp');
        }

        $now = time();

        if (!empty($data->id)) {
            $data->timemodified = $now;
            $DB->update_record('local_kursassistent_types', $data);
            return (int) $data->id;
        }

        $data->timecreated = $now;
        $data->timemodified = $now;
        if (empty($data->sortorder)) {
            $max = $DB->get_field_sql('SELECT MAX(sortorder) FROM {local_kursassistent_types}');
            $data->sortorder = ((int) $max) + 1;
        }
        return (int) $DB->insert_record('local_kursassistent_types', $data);
    }

    /**
     * Löscht einen Baustein.
     *
     * @param int $id
     */
    public static function delete_type(int $id): void {
        global $DB;
        $DB->delete_records('local_kursassistent_types', ['id' => $id]);
    }

    /**
     * Speichert die Reihenfolge der Bausteine.
     *
     * @param array $orderedids Liste von IDs in neuer Reihenfolge
     */
    public static function save_order(array $orderedids): void {
        global $DB;
        $position = 1;
        foreach ($orderedids as $id) {
            $DB->set_field('local_kursassistent_types', 'sortorder', $position, ['id' => (int) $id]);
            $position++;
        }
    }

    /**
     * Erzeugt ein Label und übernimmt eine über den Datei-Picker ausgewählte
     * Datei (Draft-Area) sauber in den Dateibereich des Labels. Funktioniert
     * unabhängig davon, aus welchem Repository die Datei stammt (lokaler
     * Upload, Nextcloud, OneDrive, PeerTube, ...).
     *
     * @param int $courseid
     * @param int $sectionnum
     * @param \stdClass $type
     * @param int $draftitemid
     * @param string $name Name des Textfeldes; leer für Titel und Dateiname
     * @return int cmid des erzeugten Labels
     */
    public static function create_label_with_file(
        int $courseid,
        int $sectionnum,
        \stdClass $type,
        int $draftitemid,
        string $name = ''
    ): int {
        global $DB, $USER, $OUTPUT;

        // Schritt 1: Label mit Platzhaltertext anlegen, um cmid/Kontext zu bekommen.
        $platzhalter = \html_writer::tag('p', get_string('dateiwirdverarbeitet', 'local_kursassistent'), ['class' => 'text-muted']);
        $cmid = self::create_label($courseid, $sectionnum, $type, $platzhalter, $name);

        $modcontext = \context_module::instance($cmid);
        $cm = get_coursemodule_from_id('label', $cmid, 0, false, MUST_EXIST);

        // Schritt 2: Datei aus der Draft-Area in den endgültigen Dateibereich des Labels übernehmen.
        file_save_draft_area_files($draftitemid, $modcontext->id, 'mod_label', 'intro', 0);

        $fs = get_file_storage();
        $files = $fs->get_area_files($modcontext->id, 'mod_label', 'intro', 0, 'id', false);
        $file = reset($files);

        $iconhtml = $OUTPUT->image_icon(self::normalize_icon($type->icon), $type->titel, 'local_kursassistent', [
            'class' => 'local-kursassistent-label-icon',
            'style' => 'width:22px;height:22px;vertical-align:middle;margin-right:4px;max-width:22px;max-height:22px;',
        ]);
        $header = \html_writer::tag('h4', $iconhtml . ' ' . s($type->titel));

        if ($file) {
            // Wichtig: itemid MUSS null sein, nicht 0. Modul-Intro-Bereiche wie mod_label/intro
            // kennen keine itemid im Pfad; ein "0" darin erzeugt eine URL, die ins Leere läuft
            // (Moodle-Core übergibt in format_module_intro() an dieser Stelle ebenfalls null).
            $url = \moodle_url::make_pluginfile_url(
                $modcontext->id,
                'mod_label',
                'intro',
                null,
                $file->get_filepath(),
                $file->get_filename()
            );
            $mimetype = $file->get_mimetype();
            if ($mimetype && strpos($mimetype, 'image/') === 0) {
                $inhalt = \html_writer::empty_tag('img', [
                    'src' => $url->out(false),
                    'alt' => s($file->get_filename()),
                    'style' => 'max-width:100%;height:auto;',
                ]);
            } else {
                $inhalt = \html_writer::link($url, $file->get_filename(), ['target' => '_blank']);
            }
        } else {
            $inhalt = \html_writer::tag('p', get_string('dateifehlt', 'local_kursassistent'), ['class' => 'text-danger']);
        }

        $DB->set_field('label', 'intro', $header . $inhalt, ['id' => $cm->instance]);

        // Ohne eigenen Namen steht der Dateiname im Namen, damit sich mehrere Bilder oder
        // Dateien in den Listen des Assistenten unterscheiden lassen.
        if ($file && trim($name) === '') {
            $dateiname = self::bereinige_name($type->titel . ': ' . $file->get_filename(), $type->titel);
            $DB->set_field('label', 'name', $dateiname, ['id' => $cm->instance]);
        }

        rebuild_course_cache($courseid, true);

        return $cmid;
    }

    /**
     * Legt eine Datei als Datei-Aktivität (mod_resource) im Kurs an.
     *
     * Im Gegensatz zum Textfeld hat die Aktivität eine eigene Seite, erscheint im
     * Arbeitsplaner der Lernenden und kennt den Abschluss „Ansehen“. Das Anlegen
     * läuft über create_module(), damit Kurs-Cache, Ereignisse und Abschluss stimmen.
     *
     * @param int $courseid
     * @param int $sectionnum
     * @param int $draftitemid Entwurfsbereich mit der Datei (Upload oder Repository-Auswahl)
     * @param string $name Name der Aktivität; leer für den Dateinamen
     * @param bool $abschlussansehen Abschluss „Ansehen“ einstellen (nur wenn der Kurs Abschluss nutzt)
     * @return int cmid der Datei-Aktivität, 0 wenn keine Datei im Entwurf liegt
     */
    public static function create_resource_with_file(
        int $courseid,
        int $sectionnum,
        int $draftitemid,
        string $name = '',
        bool $abschlussansehen = false
    ): int {
        global $CFG, $DB, $USER;

        require_once($CFG->dirroot . '/course/modlib.php');

        $usercontext = \context_user::instance($USER->id);
        $entwurf = get_file_storage()->get_area_files($usercontext->id, 'user', 'draft', $draftitemid, 'id', false);
        $datei = reset($entwurf);
        if (!$datei) {
            return 0;
        }

        $course = get_course($courseid);
        $module = $DB->get_record('modules', ['name' => 'resource', 'visible' => 1], '*', MUST_EXIST);
        $config = get_config('resource');

        $moduleinfo = new \stdClass();
        $moduleinfo->modulename = 'resource';
        $moduleinfo->module = $module->id;
        $moduleinfo->course = $course->id;
        $moduleinfo->section = $sectionnum;
        $moduleinfo->visible = 1;
        $moduleinfo->visibleoncoursepage = 1;
        $moduleinfo->name = \core_text::substr(self::bereinige_name($name, $datei->get_filename()), 0, 255);
        $moduleinfo->introeditor = ['text' => '', 'format' => FORMAT_HTML, 'itemid' => 0];
        $moduleinfo->showdescription = 0;
        $moduleinfo->cmidnumber = '';
        $moduleinfo->groupmode = 0;
        $moduleinfo->groupingid = 0;
        $moduleinfo->files = $draftitemid;
        // Darstellung und Optionen aus den Einstellungen von mod_resource übernehmen.
        $moduleinfo->display = (int) ($config->display ?? 0);
        $moduleinfo->popupwidth = (int) ($config->popupwidth ?? 620);
        $moduleinfo->popupheight = (int) ($config->popupheight ?? 450);
        $moduleinfo->printintro = (int) ($config->printintro ?? 0);
        $moduleinfo->showsize = (int) ($config->showsize ?? 0);
        $moduleinfo->showtype = (int) ($config->showtype ?? 0);
        $moduleinfo->showdate = (int) ($config->showdate ?? 0);
        $moduleinfo->filterfiles = (int) ($config->filterfiles ?? 0);
        $moduleinfo->revision = 1;

        $completioninfo = new \completion_info($course);
        if ($abschlussansehen && $completioninfo->is_enabled()) {
            $moduleinfo->completion = COMPLETION_TRACKING_AUTOMATIC;
            $moduleinfo->completionview = 1;
            $moduleinfo->completionexpected = 0;
        } else {
            $moduleinfo->completion = COMPLETION_TRACKING_NONE;
        }

        $erzeugt = create_module($moduleinfo);
        rebuild_course_cache($courseid, true);

        return (int) $erzeugt->coursemodule;
    }

    /** Darstellung eines Videos: Textfeld mit Einbettung auf der Kursseite. */
    const VIDEO_TEXT = 'text';
    /** Darstellung eines Videos: Link-Aktivität (mod_url). */
    const VIDEO_URL = 'url';
    /** Darstellung eines Videos: interaktives Video (mod_videolearn). */
    const VIDEO_INTERAKTIV = 'videolearn';

    /**
     * Prüft, ob das Plugin mod_videolearn in dieser Instanz installiert ist.
     *
     * @return bool
     */
    public static function videolearn_verfuegbar(): bool {
        $info = \core_plugin_manager::instance()->get_plugin_info('mod_videolearn');

        return $info !== null && $info->is_enabled() === true;
    }

    /**
     * Stellt die Adresse eines Videos des eigenen PeerTube-Servers auf die Einbettungs-Adresse um.
     *
     * Nur Adressen des in repository_peertubeoauth eingetragenen Servers werden umgestellt. Alle anderen
     * Adressen kommen unverändert zurück und werden nie als eingebettetes Fenster geladen.
     *
     * @param string $url Adresse des Videos
     * @return string|null Einbettungs-Adresse oder null, wenn es kein Video des eigenen PeerTube ist
     */
    public static function peertube_embed_url(string $url): ?string {
        $instanz = trim((string) get_config('peertubeoauth', 'instanceurl'));
        if ($instanz === '') {
            return null;
        }
        $instanzhost = strtolower((string) parse_url($instanz, PHP_URL_HOST));
        $teile = parse_url(trim($url));
        if (empty($teile['host']) || empty($teile['scheme']) || strtolower($teile['host']) !== $instanzhost) {
            return null;
        }
        if (!in_array(strtolower($teile['scheme']), ['http', 'https'], true)) {
            return null;
        }
        if (!preg_match('~^/(?:w|videos/watch|videos/embed)/([A-Za-z0-9_-]+)/?$~', $teile['path'] ?? '', $treffer)) {
            return null;
        }
        $port = isset($teile['port']) ? ':' . (int) $teile['port'] : '';

        return strtolower($teile['scheme']) . '://' . strtolower($teile['host']) . $port . '/videos/embed/' . $treffer[1];
    }

    /**
     * Legt ein Video als eigene Aktivität an: Link (mod_url) oder interaktives Video (mod_videolearn).
     *
     * Beide haben eine eigene Seite, erscheinen im Arbeitsplaner und können den automatischen Abschluss
     * nutzen. Der Abschluss wird nur gesetzt, wenn der Kurs die Abschlussverfolgung nutzt.
     *
     * @param int $courseid
     * @param int $sectionnum
     * @param \stdClass $type Baustein (Typ video)
     * @param string $url Adresse des Videos
     * @param string $name Name; leer für den Titel des Bausteins
     * @param string $modus self::VIDEO_URL oder self::VIDEO_INTERAKTIV
     * @return int cmid der Aktivität
     * @throws \moodle_exception wenn die Adresse oder die Darstellung nicht zulässig ist
     */
    public static function create_video_activity(
        int $courseid,
        int $sectionnum,
        \stdClass $type,
        string $url,
        string $name,
        string $modus
    ): int {
        global $CFG, $DB;

        require_once($CFG->dirroot . '/course/modlib.php');

        $url = trim(clean_param($url, PARAM_URL));
        if ($url === '' || !preg_match('~^https?://~i', $url)) {
            throw new \moodle_exception('videoadresseungueltig', 'local_kursassistent');
        }

        $course = get_course($courseid);
        $modname = $modus === self::VIDEO_INTERAKTIV ? 'videolearn' : 'url';
        if ($modname === 'videolearn' && !self::videolearn_verfuegbar()) {
            throw new \moodle_exception('videolearnfehlt', 'local_kursassistent');
        }
        $module = $DB->get_record('modules', ['name' => $modname, 'visible' => 1], '*', MUST_EXIST);

        $moduleinfo = new \stdClass();
        $moduleinfo->modulename = $modname;
        $moduleinfo->module = $module->id;
        $moduleinfo->course = $course->id;
        $moduleinfo->section = $sectionnum;
        $moduleinfo->visible = 1;
        $moduleinfo->visibleoncoursepage = 1;
        $moduleinfo->name = \core_text::substr(self::bereinige_name($name, $type->titel), 0, 255);
        $moduleinfo->introeditor = ['text' => '', 'format' => FORMAT_HTML, 'itemid' => 0];
        $moduleinfo->showdescription = 0;
        $moduleinfo->cmidnumber = '';
        $moduleinfo->groupmode = 0;
        $moduleinfo->groupingid = 0;

        $abschluss = (new \completion_info($course))->is_enabled();

        if ($modname === 'url') {
            $embed = self::peertube_embed_url($url);
            $moduleinfo->externalurl = $embed ?? $url;
            // Videos des eigenen PeerTube laufen auf der Seite der Aktivität, alles andere öffnet sich wie üblich.
            $moduleinfo->display = $embed !== null ? RESOURCELIB_DISPLAY_EMBED : RESOURCELIB_DISPLAY_AUTO;
            $moduleinfo->popupwidth = 620;
            $moduleinfo->popupheight = 450;
            $moduleinfo->printintro = 0;
            if ($abschluss) {
                $moduleinfo->completion = COMPLETION_TRACKING_AUTOMATIC;
                $moduleinfo->completionview = 1;
                $moduleinfo->completionexpected = 0;
            } else {
                $moduleinfo->completion = COMPLETION_TRACKING_NONE;
            }
        } else {
            $peertube = '\mod_videolearn\local\source\peertube';
            $geprueft = $peertube::parse_url($url);
            $moduleinfo->videourl = $url;
            $moduleinfo->videoduration = 0;
            if ($geprueft) {
                // Adresse eines PeerTube-Videos: der Server muss in mod_videolearn erlaubt sein.
                if (!$peertube::is_allowed_origin($geprueft['origin'])) {
                    throw new \moodle_exception('videolearnserver', 'local_kursassistent', '', $geprueft['origin']);
                }
                $info = $peertube::fetch_video_info($geprueft['origin'], $geprueft['id']);
                if ($info['status'] === $peertube::INFO_PRIVATE) {
                    throw new \moodle_exception('videolearnprivat', 'local_kursassistent');
                }
                if ($info['status'] === $peertube::INFO_NOTFOUND) {
                    throw new \moodle_exception('videolearnnichtgefunden', 'local_kursassistent');
                }
                $moduleinfo->videosource = 'peertube';
                // Ohne die Länge stimmen Zeitleiste und Fortschritt erst nach dem ersten Abspielen.
                $moduleinfo->videoduration = $info['status'] === $peertube::INFO_OK ? (int) $info['duration'] : 0;
            } else {
                // Anderer Link: mod_videolearn spielt direkte Video-Adressen (z. B. .mp4) ab.
                $moduleinfo->videosource = 'url';
            }
            $moduleinfo->behaviour = 'immediatefeedback';
            $moduleinfo->pauseoninteraction = 1;
            $moduleinfo->allowskip = 0;
            $moduleinfo->seekmode = 0;
            $moduleinfo->notesenabled = 1;
            $moduleinfo->grade = 100;
            $moduleinfo->maxattempts = 0;
            $moduleinfo->gradingmethod = 'highest';
            if ($abschluss) {
                // Wie im Formular von mod_videolearn vorbelegt: 80 Prozent des Videos angesehen.
                $moduleinfo->completion = COMPLETION_TRACKING_AUTOMATIC;
                $moduleinfo->completionwatchedenabled = 1;
                $moduleinfo->completionwatchedpercent = 80;
                $moduleinfo->completionanswered = 0;
                $moduleinfo->completionmingradeenabled = 0;
                $moduleinfo->completionexpected = 0;
            } else {
                $moduleinfo->completion = COMPLETION_TRACKING_NONE;
            }
        }

        $erzeugt = create_module($moduleinfo);
        rebuild_course_cache($courseid, true);

        return (int) $erzeugt->coursemodule;
    }

    /**
     * Bereinigt einen Namen für ein Textfeld und begrenzt ihn auf 100 Zeichen.
     *
     * @param string $name Eingegebener Name
     * @param string $standard Wert, wenn der Name leer ist
     * @return string
     */
    public static function bereinige_name(string $name, string $standard): string {
        $name = trim(clean_param($name, PARAM_TEXT));
        if ($name === '') {
            return $standard;
        }

        return \core_text::substr($name, 0, 100);
    }

    /**
     * Prüft, ob der Inhalt eines Textfeldes ein Lernmaterial des Assistenten ist.
     *
     * Lernmaterial sind Datei, Bild und Video. Alle Bausteine des Assistenten beginnen mit einer
     * Überschrift, die das Symbol des Bausteins trägt. Danach steht bei Lernmaterial ein Bild, ein
     * Link oder ein eingebettetes Video, bei Lerninformationen nur Text. Die Erkennung beruht auf
     * dem Inhalt und nicht auf einer Tabelle, damit sie beim Kopieren eines Kurses erhalten bleibt.
     *
     * @param string $intro Inhalt des Textfeldes
     * @return bool
     */
    public static function ist_lernmaterial_label(string $intro): bool {
        if (strpos($intro, 'local-kursassistent-label-icon') === false) {
            return false;
        }

        $rest = (string) preg_replace('#<h4\b[^>]*>.*?</h4>#is', '', $intro, 1);

        return (bool) preg_match('#<img\b|<a\b|<iframe\b|local-kursassistent-video-embed#i', $rest);
    }

    /**
     * Liefert den Namen eines Lernmaterials für die Listen des Assistenten.
     *
     * Trägt das Textfeld nur den Titel des Bausteins, etwa „Bild“, wird ein Merkmal aus dem
     * Inhalt angehängt (Dateiname, Videotitel oder Adresse), damit sich mehrere Einträge
     * unterscheiden lassen. Ein eigener Name bleibt unverändert. Es wird nichts umbenannt.
     *
     * @param string $name Name des Textfeldes
     * @param string $intro Inhalt des Textfeldes
     * @return string
     */
    public static function get_lernmaterial_anzeigename(string $name, string $intro): string {
        $titel = self::get_label_kopftitel($intro);
        if ($titel === '' || trim($name) !== $titel) {
            return $name;
        }

        $detail = self::get_lernmaterial_detail($intro);
        if (stripos($detail, $name) === 0) {
            $detail = ltrim(substr($detail, strlen($name)), ' -:');
        }

        return $detail === '' ? $name : $name . ': ' . $detail;
    }

    /**
     * Bestimmt die Art eines Textfeldes ohne Lernmaterial für die Übersicht.
     *
     * @param string $intro Inhalt des Textfeldes
     * @return string video, lerninformation oder textfeld
     */
    public static function get_textfeld_art(string $intro): string {
        if (preg_match('#<iframe\b|<video\b|<audio\b|youtu\.?be|vimeo\.com#i', $intro)) {
            return 'video';
        }
        if (strpos($intro, 'local-kursassistent-label-icon') !== false) {
            return 'lerninformation';
        }

        return 'textfeld';
    }

    /**
     * Liefert den Anzeigenamen eines Textfeldes ohne Lernmaterial für die Übersicht.
     *
     * Der Name wird aus dem Inhalt abgeleitet und gekürzt. Bei eingebetteten Videos ohne Text
     * steht „Eingebettetes Video“, wenn erkennbar mit dem Anbieter.
     *
     * @param string $name Name des Textfeldes
     * @param string $intro Inhalt des Textfeldes
     * @param string $art Art laut get_textfeld_art()
     * @return string
     */
    public static function get_textfeld_anzeigename(string $name, string $intro, string $art): string {
        $text = trim(html_entity_decode(strip_tags($intro), ENT_QUOTES, 'UTF-8'));
        $text = trim((string) preg_replace('#\s+#u', ' ', $text));
        if (preg_match('#^https?://\S+$#i', $text)) {
            $text = '';
        }
        if ($text === '' && trim($name) !== '' && !preg_match('#^https?://#i', trim($name))) {
            $text = trim($name);
        }
        $text = shorten_text($text, 60);

        if ($art === 'video') {
            $anbieter = '';
            if (preg_match('#youtu\.?be#i', $intro)) {
                $anbieter = 'YouTube';
            } else if (preg_match('#vimeo\.com#i', $intro)) {
                $anbieter = 'Vimeo';
            }
            $bezeichnung = get_string('textfeld_video', 'local_kursassistent');
            if ($anbieter !== '') {
                $bezeichnung .= ' (' . $anbieter . ')';
            }
            return $text === '' ? $bezeichnung : $bezeichnung . ': ' . $text;
        }

        return $text === '' ? get_string('textfeld_leer', 'local_kursassistent') : $text;
    }

    /**
     * Liefert den Titel aus der Überschrift eines Textfeldes des Assistenten.
     *
     * @param string $intro Inhalt des Textfeldes
     * @return string
     */
    protected static function get_label_kopftitel(string $intro): string {
        if (!preg_match('#<h4\b[^>]*>(.*?)</h4>#is', $intro, $treffer)) {
            return '';
        }

        return trim(html_entity_decode(strip_tags($treffer[1]), ENT_QUOTES, 'UTF-8'));
    }

    /**
     * Liefert ein Merkmal des Lernmaterials: Videotitel, Dateiname oder Adresse.
     *
     * @param string $intro Inhalt des Textfeldes
     * @return string
     */
    protected static function get_lernmaterial_detail(string $intro): string {
        $rest = (string) preg_replace('#<h4\b[^>]*>.*?</h4>#is', '', $intro, 1);
        $detail = '';

        if (preg_match('#<iframe\b[^>]*\btitle="([^"]*)"#i', $rest, $treffer)) {
            $detail = $treffer[1];
        } else if (preg_match('#<img\b[^>]*\balt="([^"]*)"#i', $rest, $treffer)) {
            $detail = $treffer[1];
        } else if (preg_match('#<a\b[^>]*>(.*?)</a>#is', $rest, $treffer)) {
            $detail = strip_tags($treffer[1]);
            if (preg_match('#^https?://#i', $detail)) {
                $detail = (string) parse_url($detail, PHP_URL_HOST);
            }
        }

        return shorten_text(trim(html_entity_decode($detail, ENT_QUOTES, 'UTF-8')), 60);
    }

    /**
     * Erzeugt ein Text-Label in der angegebenen Kurssektion.
     *
     * @param int $courseid
     * @param int $sectionnum
     * @param \stdClass $type Baustein-Datensatz
     * @param string $inhalt Vom Nutzer eingegebener bzw. generierter HTML-Inhalt
     * @param string $name Name des Textfeldes; leer für den Titel des Bausteins
     * @return int cmid des erzeugten Labels
     */
    public static function create_label(
        int $courseid,
        int $sectionnum,
        \stdClass $type,
        string $inhalt,
        string $name = ''
    ): int {
        global $CFG, $DB, $USER, $OUTPUT;

        require_once($CFG->dirroot . '/course/modlib.php');

        $course = get_course($courseid);

        $iconhtml = $OUTPUT->image_icon(self::normalize_icon($type->icon), $type->titel, 'local_kursassistent', [
            'class' => 'local-kursassistent-label-icon',
            'style' => 'width:22px;height:22px;vertical-align:middle;margin-right:4px;max-width:22px;max-height:22px;',
        ]);
        $header = \html_writer::tag('h4', $iconhtml . ' ' . s($type->titel));
        $fulltext = $header . $inhalt;

        $moduleinfo = new \stdClass();
        $moduleinfo->modulename = 'label';
        $moduleinfo->course = $course->id;
        $moduleinfo->section = $sectionnum;
        $moduleinfo->visible = 1;
        $moduleinfo->introeditor = [
            'text' => $fulltext,
            'format' => FORMAT_HTML,
            'itemid' => 0,
        ];
        $moduleinfo->name = self::bereinige_name($name, $type->titel);
        $moduleinfo->cmidnumber = '';
        $moduleinfo->groupmode = 0;
        $moduleinfo->groupingid = 0;
        $moduleinfo->visibleoncoursepage = 1;
        $moduleinfo->completion = 0;

        $module = $DB->get_record('modules', ['name' => 'label'], '*', MUST_EXIST);
        $moduleinfo->module = $module->id;
        $moduleinfo->modulename = $module->name;

        $created = create_module($moduleinfo);

        $log = new \stdClass();
        $log->courseid = $courseid;
        $log->userid = $USER->id;
        $log->typeid = $type->id;
        $log->cmid = $created->coursemodule;
        $log->timecreated = time();
        $DB->insert_record('local_kursassistent_log', $log);

        return (int) $created->coursemodule;
    }

    /**
     * Erzeugt eine Standard-Aktivität (Aufgabe, Forum, Test …) in einer Kurssektion.
     *
     * Nutzt die Moodle-Core-Funktion create_module(), die alle internen
     * Schritte übernimmt (Modul-Instanz, course_modules, Sektion, Events).
     *
     * @param int $courseid
     * @param int $sectionnum
     * @param string $modname z. B. 'assign', 'forum', 'quiz'
     * @param string $name Anzeigename der Aktivität
     * @param string $intro Beschreibungstext (HTML)
     * @return int cmid des erzeugten Moduls
     */
    public static function create_activity(int $courseid, int $sectionnum, string $modname, string $name, string $intro = ''): int {
        global $CFG, $DB;

        require_once($CFG->dirroot . '/course/modlib.php');

        $course = get_course($courseid);
        $module = $DB->get_record('modules', ['name' => $modname, 'visible' => 1], '*', MUST_EXIST);

        $moduleinfo = new \stdClass();
        $moduleinfo->modulename = $modname;
        $moduleinfo->module = $module->id;
        $moduleinfo->course = $course->id;
        $moduleinfo->section = $sectionnum;
        $moduleinfo->visible = 1;
        $moduleinfo->name = $name;
        $moduleinfo->introeditor = [
            'text' => $intro,
            'format' => FORMAT_HTML,
            'itemid' => 0,
        ];
        $moduleinfo->cmidnumber = '';
        $moduleinfo->groupmode = 0;
        $moduleinfo->groupingid = 0;
        $moduleinfo->visibleoncoursepage = 1;
        $moduleinfo->completion = 0;

        // Modulspezifische Pflichtfelder mit sinnvollen Defaults.
        switch ($modname) {
            case 'assign':
                $moduleinfo->submissiondrafts = 0;
                $moduleinfo->requiresubmissionstatement = 0;
                $moduleinfo->sendnotifications = 0;
                $moduleinfo->sendlatenotifications = 0;
                $moduleinfo->sendstudentnotifications = 1;
                $moduleinfo->grade = 100;
                $moduleinfo->teamsubmission = 0;
                $moduleinfo->blindmarking = 0;
                $moduleinfo->markingworkflow = 0;
                $moduleinfo->assignsubmission_onlinetext_enabled = 1;
                $moduleinfo->assignsubmission_file_enabled = 1;
                $moduleinfo->assignsubmission_file_maxfiles = 1;
                $moduleinfo->assignsubmission_file_maxsizebytes = 0;
                $moduleinfo->assignfeedback_comments_enabled = 1;
                break;
            case 'forum':
                $moduleinfo->type = 'general';
                $moduleinfo->forcesubscribe = 0;
                break;
            case 'quiz':
                $moduleinfo->preferredbehaviour = 'deferredfeedback';
                $moduleinfo->grade = 100;
                $moduleinfo->questionsperpage = 1;
                $moduleinfo->navmethod = 'free';
                break;
            case 'glossary':
                $moduleinfo->mainglossary = 0;
                $moduleinfo->globalglossary = 0;
                $moduleinfo->defaultapproval = 1;
                break;
            case 'wiki':
                $moduleinfo->wikimode = 'collaborative';
                $moduleinfo->firstpagetitle = $name;
                break;
            case 'choice':
                $moduleinfo->allowupdate = 0;
                $moduleinfo->limitanswers = 0;
                // Mindestens zwei Optionen.
                $moduleinfo->option = ['Option 1', 'Option 2'];
                $moduleinfo->limit = [0, 0];
                break;
        }

        // Felder, die das Bearbeitungsformular sonst liefert und die create_module() ohne Formular braucht.
        // Fehlen sie, schreibt Moodle NULL in Spalten, die nicht NULL sein duerfen (etwa quiz.password).
        foreach (self::activity_form_defaults($modname) as $field => $value) {
            if (!isset($moduleinfo->$field)) {
                $moduleinfo->$field = $value;
            }
        }

        $created = create_module($moduleinfo);

        return (int) $created->coursemodule;
    }

    /**
     * Standardwerte der Formularfelder einer Aktivität für das Anlegen ohne Formular.
     *
     * Die Werte entsprechen den Vorgaben der Moodle-Testgeneratoren für Test und Aufgabe.
     *
     * @param string $modname Modulname
     * @return array Feldname => Wert
     */
    private static function activity_form_defaults(string $modname): array {
        switch ($modname) {
            case 'quiz':
                $defaults = [
                    'timeopen' => 0,
                    'timeclose' => 0,
                    'attempts' => 0,
                    'attemptonlast' => 0,
                    'grademethod' => 1,
                    'decimalpoints' => 2,
                    'questiondecimalpoints' => -1,
                    'showuserpicture' => 0,
                    'shufflequestions' => 0,
                    'shuffleanswers' => 1,
                    'sumgrades' => 0,
                    'timelimit' => 0,
                    'overduehandling' => 'autosubmit',
                    'graceperiod' => 86400,
                    'quizpassword' => '',
                    'password' => '',
                    'subnet' => '',
                    'browsersecurity' => '-',
                    'delay1' => 0,
                    'delay2' => 0,
                    'showblocks' => 0,
                ];
                // Anzeigeoptionen der Rueckmeldung je Zeitpunkt (waehrend, direkt danach, spaeter, nach Schliessen).
                foreach (['during', 'immediately', 'open', 'closed'] as $when) {
                    foreach (['attempt', 'correctness', 'marks', 'specificfeedback', 'generalfeedback', 'rightanswer'] as $what) {
                        $defaults[$what . $when] = 1;
                    }
                    $defaults['overallfeedback' . $when] = ($when === 'during') ? 0 : 1;
                }
                return $defaults;
            case 'assign':
                return [
                    'alwaysshowdescription' => 1,
                    'duedate' => 0,
                    'cutoffdate' => 0,
                    'gradingduedate' => 0,
                    'allowsubmissionsfromdate' => 0,
                    'requireallteammemberssubmit' => 0,
                    'teamsubmissiongroupingid' => 0,
                    'hidegrader' => 0,
                    'revealidentities' => 0,
                    'attemptreopenmethod' => 'none',
                    'maxattempts' => -1,
                    'markingallocation' => 0,
                    'preventsubmissionnotingroup' => 0,
                    'submissionattachments' => 0,
                    'timelimit' => 0,
                ];
            default:
                return [];
        }
    }

    /**
     * Liefert die gängigen Aktivitätstypen für die Vorlagen-Auswahl.
     *
     * @return array Array von [modname => Anzeigename]
     */
    public static function get_common_activity_types(): array {
        global $DB;

        $common = ['assign', 'forum', 'quiz', 'glossary', 'wiki', 'choice',
                    'feedback', 'workshop', 'data', 'lesson', 'book', 'page', 'url', 'folder'];

        $installed = $DB->get_records_menu('modules', ['visible' => 1], '', 'name, id');

        $result = [];
        foreach ($common as $mod) {
            if (isset($installed[$mod])) {
                $result[$mod] = get_string('modulename', $mod);
            }
        }
        return $result;
    }

    /** Im Plugin gebündelte Icons (Dateiname ohne .svg unter pix/). */
    const ICONS = [
        'target-arrow', 'key', 'file', 'image', 'video', 'checklist', 'file-text',
        'bulb', 'alert-circle', 'list-numbers', 'clipboard-check', 'link',
    ];

    /**
     * Stellt sicher, dass ein Icon-Name tatsächlich als gebündeltes Icon existiert,
     * sonst Fallback auf "file-text".
     *
     * @param string $icon
     * @return string
     */
    public static function normalize_icon(string $icon): string {
        $icon = trim($icon);
        if (!in_array($icon, self::ICONS, true)) {
            return 'file-text';
        }
        return $icon;
    }
}
